# Clearcart — spec v2.1 (5 Dec, after Fable review)

**One line:** the patient neighbour boy, as an agent. Grandma wants to buy her grandson a Christmas present on her own. She only knows "the wizard boy with glasses, Lego". Clearcart talks it through with her, works out the right set, and walks her through every checkout step out loud. She taps once, at the very end.

**Scope:** one flow, end to end, polished. Not general. It's the first working version that real integrations get built on later.

## The person and the moment
- **Grandma Mary, 72, Ipoh.** She's already signed in on her phone and uses WhatsApp fine. Shopping apps beat her: tiny text, vouchers, variants, address pickers and delivery options.
- **Moment:** 22 days to Christmas. She wants to buy grandson **Daniel (10, lives in KL)** a present *herself*, as a surprise.
- **Workaround today:** she asks the neighbour's boy to help. He doesn't know what she means either, so they talk it through, and he taps through every screen for her, checking with her at each one. **Clearcart is that boy.**

## Ethos (every agent reads this before writing code, copy or prompts)
- **The basic use case:** an older person who *can* use a phone, but is beaten by shopping-app complexity, does a meaningful purchase **alone and with dignity**. The agent is a helper sitting next to her, not a chatbot and not a nanny.
- **Shopee went through an identity crisis and became radically minimal.** One thing per screen. Huge type. Lots of white space. No banners, badges, vouchers, countdowns, warnings, disclaimers, tooltips or paragraphs. If a line is longer than about 8 words, cut it.
- **Voice leads, the screen confirms.** The screen only shows what's being decided right now: the current sentence, the current choice, the current step. Never a transcript wall on the phone.
- **Agents over-write. Don't.** No "Note:", no "Please be aware", no safety boilerplate in the UI or in Momo's speech. Momo talks like a kind 16-year-old neighbour: short, warm, concrete.
- **Show what it's doing, in plain verbs.** Every tool call shows one live status line, specific to *this* task, not "Thinking…". For example: *Looking for wizard Lego for a 10-year-old… · Checking which ones arrive before Christmas… · Finding Daniel's address… · Picking the best voucher… · Writing your card… · Adding it up…* The labels come from the tool name plus its arguments, generated in code.
- **She's in charge.** Momo suggests, explains and checks; Grandma decides. Every step is confirmed. Money only moves on her tap.

## Two modes, one app (the demo opener)
The app opens as a **normal, busy, Shopee-style shop** (unbranded mock: orange header, search bar, flash-sale banners, voucher chips, a dense product grid). Grandma squints: "Aiyo, so many things." A teammate (or Grandma) taps **Simple mode**, and the screen transforms into the minimal elder view with the "Talk to Momo" orb. That contrast is the first 10 seconds of the demo. The busy mode is static and only needs to look real.

## Build and test setup
- **Dev:** everything runs locally. The Grandma view is emulated as a phone frame (390×844) in a desktop browser at `/`. The checkout rail sits beside the phone on the same page (see "Changes after review"). No deployment until the first full flow works; then `deploy-fast` (Lightsail + sslip.io).
- **Priority:** first working end-to-end version as fast as possible, then iterate on interactions. Rough edges are fine at first; broken flow is not.

## Demo (we drive it; a teammate plays Grandma)
Hardware: laptop on the projector shows the **Stage** view. Grandma's phone runs the **Grandma** view. Both are on the same live session, hosted on Lightsail + sslip.io.

| # | Beat | What the room sees and hears |
|---|---|---|
| 1 | Open | Phone shows the busy shop. Grandma is lost. Tap **Simple mode**, and it melts into one big orb, *"Talk to Momo"*. She taps it once. |
| 2 | Vague ask | *"I want to buy Daniel something for Christmas. He likes that wizard boy... with the glasses. The Lego one."* |
| 3 | It understands | *"Harry Potter! Lego has lots of those. How old is Daniel now?"* "Ten." *"And how much would you like to spend, roughly?"* "Not too much... maybe two hundred." |
| 4 | Gentle steer | Grandma: "The big castle one." Momo: *"That one is lovely, but it's RM1,899 and it's 6,000 pieces, more for grown-ups. For a ten-year-old, here are three I think he'd love."* Phone shows **A / B / C** big photo cards. |
| 5 | Product chat | "Is it too hard for him?" *"It says 8 and up, about 500 pieces. A ten-year-old can do it in an afternoon or two."* "Which one has Harry inside?" *"A and C both have a little Harry figure."* She picks by voice or by tapping. |
| 6 | Checkout, one step at a time | Each step appears as one big card, confirmed by voice: quantity → **send to Daniel's address in KL, not hers** → **delivery: code checks it arrives before 25 Dec** → gift wrap + card message (she dictates it, Momo reads it back) → voucher (best one applied by code, explained in one line) → payment method. |
| 7 | Review | Momo reads the whole order back. The phone shows one big **Buy for RM___** button. **The only required tap.** |
| 8 | Done | Giant tick. *"Done! It arrives in KL on 20 December, wrapped, with your message. Daniel won't know until he opens it."* |

The Stage view (projector) is the explainer: the mirrored phone, a live transcript, and a checkout rail that ticks off each step as it's confirmed. The room can see the agent is working through a real checkout, not chatting.

## Screens (2)
| Code | Screen | Content |
|---|---|---|
| S1 | **Grandma** (phone, huge type) | States: orb (listening/speaking) with big captions · **Pick** card (A/B/C photos, tap or say) · **Yes/No** card · **Review** with one big Buy button · **Done** tick. No shop chrome. |
| S2 | **Stage** (laptop/projector) | Mirrored S1 + transcript + checkout rail (Product, Qty, Address, Delivery, Gift, Voucher, Payment, Review). |

## How it works
1. **Voice:** `gpt-realtime-2.1` over WebRTC, with an ephemeral token from Node. Persona "Momo": warm, short sentences, one question at a time, repeats choices back, never rushes, never lectures. Barge-in on.
2. **Server-owned checkout state machine.** The model can only move it through tools; it can't skip steps or place the order.
   - `search_products(query, age?, budget?)` · `get_product(id)` (pieces, age rating, figures, size, what's in the box)
   - `show_choices(step, options[])` → S1 Pick card · `ask_yes_no(question)` → S1 Yes/No card
   - `set_checkout(field, value)` → validated by code, returns the next required step
   - `show_review()` → S1 Review. **The order is placed only by the Buy tap** (an HTTP call from S1, not a model tool).
3. **Code, not model:** delivery date vs 25 Dec for each shipping option, saved addresses (Home Ipoh / Daniel KL), best voucher, totals. The model just says what code returns.
4. **Catalog:** a mock Shopee-style "brick toy" store, about 8 listings: 3–4 Harry Potter sets across price and age, the big castle (the steer-away), and 2–3 unrelated distractors. Seeded JSON + product images. Labelled as a mock store.
5. **Sync:** S1 and S2 subscribe to the session over SSE. Tool results push UI state.
6. **Fallbacks:** a hidden text box on S2 sends typed lines into the same session (noisy hall). Plus a recorded backup video.

## Done means
- [ ] The full script above runs start to finish by voice, with only the Buy tap, twice in a row.
- [ ] "Wizard boy with glasses, Lego" lands on Harry Potter sets without hints.
- [ ] Asking for the castle gets a gentle steer, with code-sourced price and age.
- [ ] Each checkout step shows on S1 and ticks on S2 within 1 second of being confirmed.
- [ ] Delivery before Christmas, address and total all come from code; the model can't place the order.
- [ ] The typed fallback runs the same flow.

## Out of scope
Real Shopee, real payment, family members or approvals, photos/camera (deprioritised), wishlists, accounts and login (already signed in), non-English voice, other product categories.

## Changes after review (12:50)
- **Characters renamed** to Grandma Mary and grandson Daniel, so the Christmas story reads naturally to a Malaysian room. The helper stays "Momo".
- **Checkout, shorter on stage:** Momo still walks through every step, but only **address, delivery date and gift message** each get their own voice confirmation. Quantity, payment and vouchers fold into one card: *"The usual? 1 set · ShopeePay · RM20 off"*, a single yes. Steps are: product → address → delivery → gift → usual → review → Buy. Demo target: **3 minutes, timed.**
- **The "whoa" beats:** (1) the gentle castle steer, with price and age from code; (2) "the free delivery may miss Christmas"; (3) the card message read back. Pitch the insight: *elders don't fail at finding things, they fail at checkout's decisions.* The full demo is **6 decisions** (5 checkout steps: product, address, delivery, gift, usual, plus the Milo side errand), made by voice, and the only money tap is Buy. The Stage counter and the rail tell the same number. The checkout rail is the hero visual.
- **One laptop page:** `/` shows the phone frame with the checkout rail beside it (desktop layout). A separate Stage page, a real phone and Lightsail are stretch goals after the first full run.
- **Must-haves for v1:** a Reset button; the state machine's next step returned in every tool output so the script can't drift; the unhappy path where she says "just buy it" and Momo answers "Tap the big button when you're ready". Nothing is bought until the tap.
- **Demo audio:** audio out through the laptop, a raised VAD threshold, a presenter mute key (M), big captions.
- **Use of Codex is scored:** the build runs through Codex (gpt-6.2-sol) builders. Each builder appends to `hack/CODEX-LOG.md` (what it built, what it rejected).
- **Pitch lines:** "Yesterday this checkout needed the neighbour's boy. Today it needs one tap." · "The model never touches money. Address, delivery date, voucher and total come from code; the order exists only when she taps." · Stat: 74% of Malaysians use AI for shopping, yet over half hesitate to delegate purchases (Adyen, in research/).
- **Deadlines:** backup video by 16:00, write-up + public repo by 16:10.
