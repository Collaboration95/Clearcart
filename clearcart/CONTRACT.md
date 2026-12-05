# Clearcart build contract (v1)

Read `SPEC.md` (especially **Ethos**) first. This file sets the interfaces so the server, voice and UI can be built in parallel. If you have to change an interface, change it here too and say so in your report.

## Stack
- Node 26, **no build step**. Server: `node server.js` on `PORT=5180` (default). Prefer zero dependencies (node:http, global fetch). If you really need one, only `express`.
- Web: plain HTML + CSS + ES modules served from `web/`. No frameworks, no bundler.
- `.env` in `clearcart/` holds `OPENAI_API_KEY`. Never send it to the browser.
- Realtime: `gpt-realtime-2.1` over WebRTC in the browser. The server mints an ephemeral key via `POST https://api.openai.com/v1/realtime/client_secrets`. Working reference (read-only): `/Users/speedpowermac/Documents/projects/CODE_MAIN/personal/voice-hk/apps/openai/server.js` and `src/live.ts`.

## Files and owners
| Owner | Files |
|---|---|
| server | `server.js`, `lib/catalog.js`, `lib/checkout.js`, `lib/labels.js`, `lib/tools.js`, `data/catalog.json`, `data/user.json`, `scripts/smoke.mjs`, `package.json` |
| voice | `web/js/agent.js`, `lib/prompt.md` |
| ui | `web/index.html`, `web/css/*`, `web/js/app.js`, `web/js/busy.js`, `web/js/fixtures.js`, `web/img/*` |

## How a turn works
1. The Grandma page (`/`) runs the realtime session (`agent.js`). The model calls a tool.
2. `agent.js` → `POST /api/tool {name, args}`. The server immediately broadcasts `activity` (a plain-verb label from `labels.js`), runs the tool against the single in-memory session, broadcasts the new `state`, and returns `{output}`. `agent.js` sends `output` back as `function_call_output` + `response.create`.
3. UI taps (pick card, yes/no) → `POST /api/pick {step, value}`. The server applies it and broadcasts `state`. The Grandma page also tells the model, e.g. `"(Grandma tapped: Hogwarts Express)"`, as a user text item + `response.create`.
4. **Buy** → `POST /api/buy`. Allowed only when `state.step === "review"`. Sets `order`, `card = {type:"done"}`. The Grandma page tells the model `"(Order placed. Arrives <date>.)"` so Momo celebrates in one or two sentences.
5. Captions: `agent.js` posts finished transcript lines to `POST /api/caption {role:"momo"|"nenek", text}`. The server appends to `transcript`, sets `caption`, broadcasts.

## Endpoints
| Method | Path | Body → Response |
|---|---|---|
| GET | `/` | `web/index.html`: desktop layout with the phone frame (390×844) on the left, and the checkout rail + live transcript + typed-fallback box + Reset button on the right |
| GET | `/api/token` | → `{value, expires_at}` ephemeral key. The session config (model, voice `marin` or similar, instructions from `lib/prompt.md`, tools from `lib/tools.js`, server VAD) is set here. |
| GET | `/api/state` | → `State` |
| GET | `/api/events` | SSE. `event: state` (full State JSON), `event: inject` (`{text}`, typed fallback for the Grandma page to send to the model as a user message) |
| POST | `/api/tool` | `{name, args}` → `{output}` (output = JSON string for the model) |
| POST | `/api/pick` | `{step, value}` → `State` |
| POST | `/api/buy` | → `State` or 409 |
| POST | `/api/caption` | `{role, text}` → 204 |
| POST | `/api/agent` | `{status}` (idle/connecting/listening/thinking/speaking) → 204 |
| POST | `/api/mode` | `{mode:"busy"|"simple"}` → `State` |
| POST | `/api/say` | `{text}` → 204, broadcasts `inject` |
| POST | `/api/reset` | → `State` (fresh session) |

## State
```js
{
  mode: "busy" | "simple",
  agent: { status: "idle"|"connecting"|"listening"|"thinking"|"speaking", activity: null | "Checking which ones arrive before Christmas…" },
  caption: null | { role: "momo"|"nenek", text },        // current line only
  transcript: [{ role, text }],                            // Stage only
  step: "product"|"address"|"delivery"|"gift"|"usual"|"review"|"done",
  steps: [{ key, label, done, value }],                    // checkout list on Stage; value is a short human string like "Hogwarts Express"
  card: null
    | { type: "pick", step, title, options: [{ id, label, sub, price, image, tag }] }   // tag e.g. "Arrives 12 Dec" or "May miss Christmas"
    | { type: "yesno", question }
    | { type: "review", lines: [{ label, value }], total }   // total in RM, number
    | { type: "done", message },
  checkout: { product, qty, address, delivery, gift_wrap, gift_message, voucher, payment, subtotal, shipping, discount, total },
  order: null | { id, arrives, total }
}
```
Activity is cleared (set to null) about 1.2 s after the tool returns, so it reads as a live verb line.

## Tools (realtime function definitions in `lib/tools.js`)
| Tool | Args | Does |
|---|---|---|
| `search_products` | `query`, `age?`, `max_price?` | Returns up to 5 listings: id, title, price, age, pieces, figures, one-line summary |
| `get_product` | `id` | Full details: pieces, age, size, minifigures, difficulty note, what's in the box, rating |
| `show_options` | `step`, `product_ids?` | Puts a pick card on Grandma's screen. For `product`, pass 2–3 ids. For `address`/`delivery`/`payment`, the server builds the options from `user.json` plus code (delivery tags come from code). |
| `ask_yes_no` | `question` (≤8 words), `step?` | Puts a yes/no card on screen. For step `usual`, the server writes the question itself: "The usual? 1 set · ShopeePay · RM20 off" |
| `set_checkout` | `field`, `value` | fields: `product`(id), `address`(id), `delivery`(id), `gift_wrap`(bool), `gift_message`(string), `usual`(true: qty 1 + ShopeePay + best vouchers), plus optional overrides `qty`(int) and `payment`(id). Validates, recomputes totals, auto-applies the best voucher, returns `{ok, next_step, next_hint, summary}` or `{ok:false, reason, next_step}`. **Every tool output includes `next_step` and a one-line `next_hint`** (e.g. "Ask where to send it: show_options address") so the model can't drift. |
| `show_review` | — | Only when every step is done. Puts the review card with the Buy button on screen |

The model can't place the order; there's no tool for it.

## Activity labels (`lib/labels.js`, specific, never "Thinking…")
- `search_products` → `Looking for {query} for a {age}-year-old…` (drop parts that are missing)
- `get_product` → `Reading the {title} box…`
- `show_options` product → `Picking three good ones…` · address → `Finding Daniel's address…` · delivery → `Checking which ones arrive before Christmas…` · payment → `Checking your ShopeePay balance…`
- `set_checkout` gift_message → `Writing your card…` · delivery → `Booking delivery…` · otherwise → `Adding it up…`
- `show_review` → `Putting it all together…`

## Seed data (server writes it; voice writes the prompt against it)
"Today" is fixed at **2026-12-05** in code. Christmas cutoff is 2026-12-24.

**catalog.json** (mock brick-toy store, prices in RM):
| id | title | price | age | pieces | figures | note |
|---|---|---|---|---|---|---|
| hp-express | Harry Potter Hogwarts Express Train | 179 | 8+ | 412 | Harry, Ron, Hermione | the best fit |
| hp-greathall | Harry Potter Hogwarts Great Hall | 209 | 8+ | 538 | Harry, Dumbledore, Nearly Headless Nick | slightly over budget; the voucher brings it under |
| hp-hedwig | Harry Potter Hedwig the Owl | 159 | 10+ | 630 | none (display model, wings move) | |
| hp-castle | Harry Potter Hogwarts Castle Collector's Edition | 1899 | 18+ | 6020 | 27 figures | the one to steer away from |
| ninjago-dragon | Ninja Fire Dragon | 149 | 8+ | 380 | 4 ninjas | distractor |
| city-fire | City Fire Station | 229 | 6+ | 540 | 5 | distractor |
| space-shuttle | Space Shuttle Explorer | 199 | 9+ | 470 | 2 astronauts | distractor |

Each item also has `summary` (one plain sentence), `difficulty` ("A ten-year-old can finish it in an afternoon or two."), `in_box`, `rating`, `sold`, `image` (`/img/<id>.svg`).

**user.json:** Grandma Mary. Addresses: `home` "Home — 12 Jalan Bendahara, Ipoh" (default) and `daniel` "Daniel — 8-3 Residensi Bangsar, Kuala Lumpur" (used before). Payment: `shopeepay` "ShopeePay — RM 320.00 balance" (default), `visa` "Visa •• 4821", `cod` "Cash on delivery". Vouchers: `shop15` RM15 off on min spend RM150; `freeship` free shipping on min spend RM100.

**Delivery options (computed in code from "today"):**
- `economy` Free · arrives 23–28 Dec · tag **"May miss Christmas"**
- `standard` RM4.90 · arrives 11–13 Dec · tag "Arrives before Christmas"
- `express` RM12.00 · arrives 8 Dec · tag "Arrives 8 Dec"

Gift wrap is RM5.00. The free-shipping voucher applies to standard shipping. Best voucher = whichever saves more. (In code, stack shop15 + freeship.)

## The scripted flow everyone builds for
busy shop → Simple mode → orb → "something for Daniel for Christmas… wizard boy with glasses, Lego" → age 10, about RM200 → asks for the big castle → gentle steer → pick card of 3 HP sets → Q&A ("too hard?", "which has Harry?") → pick Hogwarts Express → address: Daniel → delivery: standard (Momo points out the free one may miss Christmas) → gift wrap yes + dictated message, read back → "the usual?" yes → review → (she says "just buy it" → "Tap the big button when you're ready") → **tap Buy** → done. Target: 3 minutes.

## Every builder
- Stay inside your files. Don't commit; the orchestrator commits.
- Append 2–4 lines to `hack/CODEX-LOG.md`: what you built, one thing you rejected or fixed, and how you checked it.
- Check your own work before reporting (server: `node scripts/smoke.mjs` runs the full flow through `/api/tool`; UI: renders every card type from `fixtures.js` with no console errors; voice: the token endpoint plus a connect check if the server exists, otherwise code review against the contract).
- Report in ≤10 lines: files, how to run, known gaps.

## v1.1: interruptions, side errands, changing her mind (added 13:20)
Momo must feel like a real conversation, not a form: quick, warm, a bit playful (think Grok's voice mode: natural backchannels like "Ooh, nice", "Got it", rolling with tangents), never robotic.

**Side errand (reorder from history).** Mid-flow, Grandma says e.g. "Oh, by the way, my Milo finished." Momo: "Same Milo as last time? I'll put it up." → one yes/no card → tap → done → "Done, it's coming to your house Tuesday. Okay, back to Daniel's present: we were choosing delivery."
- `data/user.json` gets `past_orders`: `milo` Milo Activ-Go 1.5kg tin RM38.90 (last 12 Nov) · `rice` Jasmine rice 5kg RM26.50 (last 3 Nov) · `panadol` Panadol 20 tablets RM8.90 (last 20 Oct) · `oil` Cooking oil 2kg RM14.20 (last 3 Nov).
- Tool `find_past_order({query})` → best matches from history (title, price, last date).
- Tool `propose_reorder({past_order_id, qty?})` → server pauses the main flow (`state.paused_step = state.step`) and shows `card = {type:"yesno", step:"reorder", question:"Reorder Milo 1.5kg? RM38.90", sub:"To your home · ShopeePay · arrives Tue"}`. Ships to home, pays with ShopeePay, standard delivery, all computed in code.
- Tap Yes → `POST /api/pick {step:"reorder", value:true}` places the side order (it's her own tap, so money rules hold), pushes to `state.side_orders [{id,title,total,arrives}]`, restores the previous card/step and clears `paused_step`. Tap No → cancel and restore. If she says "yes" out loud, Momo says "Just tap yes." The tool output and the notify text both carry `resume_step` + `resume_hint`.
- Labels: `find_past_order` → `Checking what you bought before…` · `propose_reorder` → `Finding your usual {title}…`.

**Changing her mind / going back.** `set_checkout` accepts any field at any time before `done`. Changing `product` keeps address/gift but recomputes totals. `next_step` is always the first incomplete step. `show_options product` can be called again at any time ("show me the owl again"). Tool outputs stay short and always carry `next_step` + `next_hint`.

**State additions:** `paused_step: null|string`, `side_orders: []`. The UI shows side orders as small lines under the rail ("Also: Milo 1.5kg · RM38.90 ✓").

## v1.2: stage proof — code-checked facts, money lock, session counter (added 15:40)
**State additions** (server-owned; the model never writes them):
- `facts: [{ kind, text, source: "code" }]`: at most 4, newest last, one per `kind` (a new fact of the same kind replaces the old one). Kinds: `product` (product saved, or get_product only while no product is confirmed: "Hogwarts Express Train: RM179 · ages 8+"), `address` ("Saved address: Daniel, Kuala Lumpur"), `delivery-risk` (show_options delivery: "Free delivery arrives 23–28 Dec, may miss Christmas"), `delivery` ("Standard arrives 11–13 Dec, before 24 Dec"), `voucher` ("Best vouchers: RM19.90 off"), `total` (show_review: "Total RM149 after RM19.90 off"), `paid` (Buy: "Paid RM149 on Grandma's tap"). The Stage shows the latest 3 (2 below 820 px tall) under the rail with a "✓ code" chip.
- `lock_nudge: null | ms timestamp`: set by `nudge_buy`. When it changes, the Buy button pulses and a dark lock pill (inline SVG, no emoji) shows on the Stage activity line and above the phone's Buy button until Buy or 8 s; Reset clears it (v1.3).
- `session: { started_at, ended_at, elapsed_ms, decisions, taps }`: `started_at` on Simple mode or first non-idle agent status; `ended_at` on Buy (the counter freezes). `decisions` = confirmed rail steps (product, address, delivery, gift, usual; review is the Buy tap) + side errands (v1.3: same number as the rail's "x of 5 decided · +n errand"; the full demo ends at 6). `taps` = successful `/api/pick` + `/api/buy`. `elapsed_ms` is recomputed on every broadcast and `GET /api/state`; the Stage ticks locally between updates ("1:48 · 6 decisions · 1 tap").
- Review step semantic: `steps[review].done` is true only after a successful Buy (`show_review` sets its value but leaves it active).

**Tool addition:** `nudge_buy` (no args). The model calls it when Grandma asks it to buy or pay by voice, then says "Tap the big button when you're ready." It sets `lock_nudge`, never buys, and works during a paused reorder. Returns `{ ok, say, buy_button_on_screen, next_step, next_hint }`. Label: "Waiting for your tap…".

## v1.3 UI note (Opus)
- `/` shows only the phone screen, full-bleed, when the viewport is ≤600px wide or the URL has `?phone`. Settings sheet inside the phone uses existing `/api/reset` and `/api/mode`; no API changes.
