# Sera FX402 facilitator (x402 scheme `fx`)

An [x402](https://github.com/coinbase/x402) facilitator for the **`fx` scheme**: the payer pays in
**any stablecoin they hold**, and the seller receives **at least the exact amount of the token they
asked for**, or nothing moves. Sera settles the swap and the delivery in one on-chain transaction.

- Scheme spec: [`../x402/fx/scheme_fx.md`](../x402/fx/scheme_fx.md)
- EVM / Sera binding: [`../x402/fx/scheme_fx_evm.md`](../x402/fx/scheme_fx_evm.md)
- Upstream proposal text: [`../x402/fx/UPSTREAM.md`](../x402/fx/UPSTREAM.md)

**Status:** v0.3.0. Unit-tested against a fake Sera API (44 tests). Not yet run end to end on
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

| Env                   | Default              | Notes                                                                                                    |
| --------------------- | -------------------- | -------------------------------------------------------------------------------------------------------- |
| `FX_NETWORKS`         | `eip155:11155111`    | add `eip155:1` only with `FX_MAINNET_ACK=true`                                                           |
| `SERA_API_<chainId>`  | Sera's public API    | override per chain                                                                                       |
| `RPC_URL_<chainId>`   | unset                | enables EIP-1271 wallets, balance checks and on-chain delivery confirmation                              |
| `SERA_API_KEY`        | unset                | `key:secret`, only to look up the settlement tx hash via `/fills`                                        |
| `FX_STATE_DB`         | unset (memory)       | SQLite path for settle results; required on mainnet                                                      |
| `FX_QUOTE_TOKEN`      | unset                | bearer required on `/fx/quote`                                                                           |
| `FX_QUOTE_PER_MINUTE` | `30`                 | per-IP limit on `/fx/quote`                                                                              |
| `FX_TRUST_PROXY`      | unset                | `true` to read the client IP from `X-Forwarded-For`                                                      |
| `FX_DENYLIST_FILE`    | unset                | file of blocked addresses; mainnet also always uses the Chainalysis Sanctions Oracle (needs `RPC_URL_1`) |
| `FX_SETTLE_TOKEN`     | unset                | bearer required on `/settle`                                                                             |
| `HOST` / `PORT`       | `127.0.0.1` / `8403` |                                                                                                          |

### Official x402 SDK (`@x402/core`)

```ts
import { FxEvmClientScheme, FxEvmServerScheme, FxEvmFacilitatorScheme } from "./src/sdk.js";
client.register("eip155:11155111", new FxEvmClientScheme({ wallet, sera, payWith: [USDC, XSGD] }));
server.register(
  "eip155:11155111",
  new FxEvmServerScheme({ defaultAsset: { address: EURC, decimals: 6 } }),
);
facilitator.register("eip155:11155111", new FxEvmFacilitatorScheme(fxFacilitator));
```

`FxEvmServerScheme` supports the `authorization` (default) and `upfront` flows. Use
`paymentFlow: "upfront"` for slow handlers so the quote can't expire mid-request.

A runnable seller and buyer are in [`../examples/fx402-seller`](../examples/fx402-seller).
Wallet support and a Privy agent policy are in [`../x402/fx/WALLETS.md`](../x402/fx/WALLETS.md).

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
- **Payment size.** On Ethereum mainnet gas makes `fx` suit payments of a few dollars and up.
  Verify rejects inputs below Sera's minimum trade size (`fx_amount_below_minimum`), and
  `/fx/quote` refuses when gas is over 10% of the payment (`fx_gas_too_high`) and returns the
  rate and gas in `cost` so the payer sees them before signing.
- **Allowance check.** Verify checks balances but not the ERC-20 allowance; Sera returns
  `ALLOWANCE_INSUFFICIENT` at settle (mapped to `insufficient_funds`).
- **Cross-chain.** Payers on Base cannot use this yet; Sera settles on Ethereum only.
