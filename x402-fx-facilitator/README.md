# Sera FX402 facilitator (x402 scheme `fx`)

An [x402](https://github.com/coinbase/x402) facilitator for the **`fx` scheme**: the payer pays in
**any stablecoin they hold**, and the seller receives **at least the exact amount of the token they
asked for**, or nothing moves. Sera settles the swap and the delivery in one on-chain transaction.

- Scheme spec: [`../x402/fx/scheme_fx.md`](../x402/fx/scheme_fx.md)
- EVM / Sera binding: [`../x402/fx/scheme_fx_evm.md`](../x402/fx/scheme_fx_evm.md)
- Upstream proposal text: [`../x402/fx/UPSTREAM.md`](../x402/fx/UPSTREAM.md)

**Status:** v0.1.0. Unit-tested against a fake Sera API (30 tests). Not yet run end to end on
Sepolia. Sera runs on Ethereum mainnet and Sepolia only, so those are the only networks.

## How a payment works

```
Seller 402:  scheme "fx", asset EURC, amount 10.00, payTo 0xSeller
Payer:       POST /fx/quote (or Sera /swap/quote directly) with inputToken = USDC
             → Sera Intent: pay ≤ 11.15 USDC, seller gets ≥ 10.00 EURC, recipient 0xSeller
             signs the Intent (EIP-712, plus an EIP-2612 permit if Sera asks for one)
Seller:      POST /verify  → checks every signed field against the 402
             runs the request
             POST /settle  → Sera POST /swap → SeraSOR.executeIntent on-chain
             → (with RPC) confirms Transfer(EURC → 0xSeller) ≥ 10.00 in the receipt
```

## Why the facilitator can't lose anyone's money

It holds **no private key and no funds**. Sera's relayer pays gas (folded into the quote). The
payer's signature binds the recipient, output token, minimum output, input cap, wallet pull amount,
uuid and deadline, and `SeraSOR` enforces all of them on-chain. A hacked facilitator can refuse or
delay payments. It cannot redirect them, overcharge the payer, or short the seller.

## Endpoints

| Endpoint         | Purpose                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------- |
| `GET /supported` | x402 v2 `kinds`: `fx` on each configured network                                            |
| `POST /verify`   | x402 v2 verify (read-only)                                                                  |
| `POST /settle`   | x402 v2 settle (idempotent per intent uuid)                                                 |
| `POST /fx/quote` | `{requirements, payer, inputToken}` → Sera Intent sized so output ≥ amount (≤ 0.5% surplus) |

## Run

```bash
npm install           # from the repo root
cd x402-fx-facilitator
npm test
npm start             # Sepolia, 127.0.0.1:8403
```

| Env                  | Default              | Notes                                                                       |
| -------------------- | -------------------- | --------------------------------------------------------------------------- |
| `FX_NETWORKS`        | `eip155:11155111`    | add `eip155:1` only with `FX_MAINNET_ACK=true`                              |
| `SERA_API_<chainId>` | Sera's public API    | override per chain                                                          |
| `RPC_URL_<chainId>`  | unset                | enables EIP-1271 wallets, balance checks and on-chain delivery confirmation |
| `SERA_API_KEY`       | unset                | `key:secret`, only to look up the settlement tx hash via `/fills`           |
| `FX_SETTLE_TOKEN`    | unset                | bearer required on `/settle`                                                |
| `HOST` / `PORT`      | `127.0.0.1` / `8403` |                                                                             |

### Payer side

```ts
import { createFxPayment } from "./src/client.js";
const payment = await createFxPayment({ requirements, inputToken: USDC, wallet, sera });
// send base64(JSON(payment)) in PAYMENT-SIGNATURE
```

### Sepolia end to end

```bash
PAYER_PRIVATE_KEY=0x... INPUT_TOKEN=0x... OUTPUT_TOKEN=0x... PAY_TO=0x... AMOUNT=1000000 \
RPC_URL_11155111=https://... npm run e2e:sepolia
```

## Known gaps

- **Exact output.** Sera quotes by input amount, so the quoter searches for an input that covers
  the target. The seller can get up to 0.5% more than asked. An exact-output quote
  (`to_amount`) in Sera's `/swap/quote` would remove this.
- **Settlement tx hash.** `POST /swap` may return only a `trade_id`. The facilitator looks the hash
  up via `/fills` when `SERA_API_KEY` is set, and otherwise returns `settlement_pending`. Confirm the
  real response shape on Sepolia.
- **Idempotency store** is in memory. Sera also enforces single use on-chain, so a restart cannot
  cause a double payment, only a lost cached response.
- **Allowance check.** Verify checks balances but not the ERC-20 allowance; Sera returns
  `ALLOWANCE_INSUFFICIENT` at settle (mapped to `insufficient_funds`).
- **Cross-chain.** Payers on Base cannot use this yet; Sera settles on Ethereum only.
