# Kiln House: an AI Connect shop that orders once

A small ceramics shop with an [AI Connect](https://github.com/tensorpass/aiconnect) assistant. Visitors bring their own AI. It searches the shop, fills the cart, and orders only what the customer approved, one time, even when the confirmation gets lost.

It is a demo: no payment is taken and nothing ships.

## Run it

Needs Node 22 or later.

```sh
npm install
npm start
```

Open http://localhost:7110 and connect your AI with the AI Wallet extension or sign in with OpenRouter. To offer Sign in with TensorPass as well, start it with a site key in `TENSORPASS_SITE_KEY`.

Try "Two bowls for ramen, dishwasher safe", then "Order what is in my cart". To see the hard case, press **Lose the next confirmation** before you order.

## How an order stays safe

| Risk | What the shop does |
| --- | --- |
| The assistant orders without asking | `place_order` has an `ask` rule, so every order waits for the customer. Cart changes run at once because they are easy to undo. |
| The cart changes after the customer approved | The call repeats the order text, delivery and total from the approval card. The server refuses it if they no longer match the cart. |
| The same call arrives twice | Every copy carries AI Connect's idempotency key. One key places one order. |
| The order is placed but its answer is lost | The cart is already empty, so a second attempt orders nothing, and the refusal names the order that went through. `list_orders` gives the same answer. |
| A cart change arrives twice | `set_cart_item` sets a quantity instead of adding to it. |

The lost answer matters on the current release. With `aiconnect-elements` 0.1.27, a 502 after a placed order reaches the model as a plain tool error, so a model may reasonably order again. [Pull request 952](https://github.com/tensorpass/aiconnect/pull/952) changes that to an unknown outcome in later versions. This shop places one order in both cases.

## Tests

```sh
npm test              # the shop rules and the MCP server
npm run test:browser  # the real page and AI Connect script in Chrome
```

The browser tests play the visitor's AI with a scripted wallet, so they need no account and cost nothing. They cover an assistant that checks its orders after a lost answer and one that orders again at once. They do not show how a real model behaves.

## Files

- `shop.mjs`: catalog, cart and order rules
- `mcp.mjs`: the five tools the assistant can use
- `server.mjs`: the page, the MCP endpoint and the live cart
- `public/`: the shop page

Carts and orders live in memory, one per browser, and go away when the server restarts.

## How it was made

Built by Haris Kamran with Claude Code, which wrote much of the code and tests.
