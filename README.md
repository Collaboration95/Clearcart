<p align="center">
  <img src="docs/images/banner.gif" width="880" alt="The Clearcart laptop view: the busy shop melts into one orange orb, Momo talks Grandma through picking a Harry Potter set, the address, delivery and gift, and the checkout rail ticks off each step until the order is done.">
</p>

# Clearcart: the neighbour boy who helps Grandma check out

**Sea × OpenAI Regional Codex Hackathon · Malaysia · Team Bridge**

Grandma Mary, 72, wants to buy her grandson Daniel a Christmas present on her own. All she knows is "the wizard boy with glasses, Lego". Shopping apps beat her with tiny text, vouchers, variants, address pickers and delivery options. **Clearcart is a voice helper called Momo that talks it through with her, finds the right set and walks her through every checkout step out loud. She taps once, on Buy.**

[**Open Clearcart ↗**](https://47-130-87-84.sslip.io) (on a phone you get Grandma's screen; on a laptop, the phone plus the live checkout rail)

> **Everything runs from [`clearcart/`](clearcart/)**, the source code for our submission.

![Grandma's phone: the busy shop, tap Simple mode, talk to Momo, pick a set from three big cards, review the order with one Buy button, done](docs/images/phone.jpg)

## How it works for Grandma

1. **Tap Simple mode.** The app opens as a normal, busy shop. One tap melts it into a single orb: *Talk to Momo*.
2. **Just say it.** "Something for Daniel. The wizard boy with glasses, the Lego one." Momo works out it's Harry Potter, asks his age and her budget, and gently steers her off the RM1,899 castle meant for adults.
3. **Decide one thing at a time.** Each step is one big card she answers by voice or by tapping: which set, send it to Daniel's address in KL, a delivery that arrives before Christmas, gift wrap with the card message she dictates, and "the usual?" for quantity, payment and voucher.
4. **Tap Buy.** Momo reads the whole order back. The only tap that moves money is the big **Buy for RM169** button.

The full demo is **6 decisions and 1 money tap**.

## What the room sees

![The laptop view: Grandma's phone on the left, the checkout rail ticking off product, address, delivery, gift and usual on the right, with facts checked by code and the live conversation](docs/images/stage.jpg)

On the laptop, the phone sits next to a checkout rail that ticks off each step the moment she confirms it. Facts that come from code (the delivery date, the best voucher, the total) are marked **✓ CODE**, and the live conversation runs underneath. The room can see a real checkout being worked through, not a chat.

## Inside

**The model never touches money.** The server owns the checkout as a state machine, and Momo can only move it through tools: `search_products`, `get_product`, `show_choices`, `ask_yes_no`, `set_checkout` and `show_review`. Every tool result returns the next required step, so the conversation can't skip ahead or drift. The order is placed only by the Buy tap, an HTTP call from the phone that the model has no tool for.

**Code decides the facts.** Whether each delivery option arrives before 25 December, Grandma's saved addresses, the best voucher and the total are all worked out in [`lib/checkout.js`](clearcart/lib/checkout.js). Momo just says what code returns.

**Show what it's doing, in plain words.** Every tool call shows one live status line written for this task, such as *Looking for wizard Lego for a 10-year-old…* or *Checking which ones arrive before Christmas…*, generated from the tool name and its arguments in [`lib/labels.js`](clearcart/lib/labels.js).

**One Node server, no framework.** It serves the page, holds the session and pushes every change to the phone and laptop over server-sent events. Voice is GPT Realtime over WebRTC with an ephemeral token, so the API key never reaches the browser.

## Run locally

Requires **Node.js 26+**. There are no dependencies to install.

```sh
gh repo clone Collaboration95/Clearcart
cd Clearcart/clearcart
echo "OPENAI_API_KEY=sk-..." > .env
node server.js
```

Open **http://localhost:5180**. Add `?phone` to see only Grandma's screen on a laptop. Talking to Momo needs the key; the busy shop and `?fixture` (a click-through of every screen) work without it. **Reset** at the top right, or **Start over** in the phone's settings, clears the session between runs. With the server running, `npm run smoke` walks the whole checkout through the API.

## Repository guide

| Path | What's there |
| --- | --- |
| [`clearcart/`](clearcart/) | Source code for the submission |
| [`clearcart/SPEC.md`](clearcart/SPEC.md) | The product spec and demo script |
| [`clearcart/infra/`](clearcart/infra/) | Terraform and deploy script for the Lightsail box |

---

Built in a day by **Frankie Kok, Guru Prasath, Xavier Loo and Syafiq Daniel**. Products, prices, addresses and vouchers are demo data from a mock toy store; nothing is ever charged or shipped.
