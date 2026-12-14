# FX402 seller example

> **Trial software.** Sera FX402 is offered as-is, on a trial basis. You are responsible for your
> own transactions and for complying with the laws that apply to you. Settlement by Sera.cx.

A paid `/report` endpoint priced in the seller's own token (x402 scheme `fx`). Buyers pay in any
stablecoin Sera can route; the seller receives `PRICE` of `ASSET`.

```bash
# facilitator (another terminal): npx sera-x402-fx-facilitator
ASSET=0x... PAY_TO=0x... PRICE=2000000 npm start          # seller on :8404
PAYER_PRIVATE_KEY=0x... INPUT_TOKEN=0x... npm run buy       # testnet buyer
```

Set `SETTLE_FIRST=true` to settle before the handler runs (`upfront` flow).
