# Scheme: `fx`

## Summary

`fx` is a scheme for **cross-currency payments**. The resource server asks to be paid an
**exact amount of a specific token** (for example 10.00 EURC). The client may pay in **any
token it holds** (for example USDC or MYRT). A swap venue converts the client's token into the
requested token as part of settlement, and the output is delivered straight to the resource
server's `payTo` address.

With `exact`, the client must already hold the token the server asked for. `fx` removes that
requirement. The server keeps exactly the guarantee it has with `exact`: at least `amount` of
`asset` arrives at `payTo`, or nothing moves at all.

The swap and the delivery happen in one atomic settlement. There is no intermediate account
that holds the client's funds between "client paid" and "server received".

## Example Use Cases

- A European API priced in EURC, paid by an agent that only holds USDC.
- A Malaysian merchant that wants MYR stablecoin, paid by a tourist's agent holding USDC or XSGD.
- A marketplace of agents that each price in their home currency, paying each other without
  pre-converting balances.

## Payment Flow

`fx` supports two flows:

| Flow                      | When to use                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `authorization` (default) | The handler finishes well inside the quote's life. Nothing moves if the handler fails.                                               |
| `upfront`                 | The handler may run long, or the server wants finality before doing work. Settle runs first, so the quote cannot expire mid-request. |

Because the payment includes a market quote, the client's authorization is short-lived: its
deadline SHOULD NOT exceed `maxTimeoutSeconds`. With `authorization`, a quote can expire while the
handler runs and settlement then fails with `fx_quote_expired` after the work is done. Servers
whose handler can take more than about a third of `maxTimeoutSeconds` SHOULD advertise
`extra.paymentFlow: "upfront"`.

## Core Properties (MUST)

Every network implementation of `fx` MUST enforce all of the following. "Enforce" means the
property holds even if the facilitator is malicious, because it is bound by the client's
signature and checked by the settlement venue or chain, not by the facilitator.

### 1. Output binding

The client's signed authorization MUST bind:

- the **output token**, equal to `PaymentRequirements.asset`,
- the **recipient**, equal to `PaymentRequirements.payTo`,
- a **minimum output amount** greater than or equal to `PaymentRequirements.amount`.

Settlement MUST either deliver at least the minimum output of the output token to the recipient,
or revert entirely.

### 2. Input cap

The client's signed authorization MUST bind the **input token** and a **maximum input amount**.
Settlement MUST NOT take more than that amount of that token from the client.

### 3. Atomicity

Taking the client's input and delivering the output MUST happen in a single atomic settlement.
A partially executed swap MUST NOT be possible.

### 4. Single use and time bound

Each authorization MUST be settleable at most once (a nonce or uuid), and MUST carry a deadline
after which it cannot be settled.

### 5. Same-asset payments

If the client holds `asset` itself, it SHOULD use the `exact` scheme. Facilitators MAY reject an
`fx` payment whose input token equals the output token.

## Amount semantics

`PaymentRequirements.amount` is the amount the **server receives**, in atomic units of `asset`.
It is not the amount the client pays. The client's cost is `amount` converted at the venue's rate,
plus the venue's fee and any gas the venue folds into the quote. Clients learn that cost from a
quote before they sign.

Because most venues quote by input amount, the delivered output MAY be slightly above `amount`.
Any surplus goes to `payTo`. Implementations SHOULD keep the surplus small (see the network
documents for the tolerance each one uses) and MUST NOT deliver less than `amount`.

## Payment size and cost

An `fx` payment is a swap, so it costs more to settle than a plain transfer: the venue's fee and
spread, plus gas for a multi-leg swap. On a high-fee network that cost can exceed a small payment.

- Venues have a minimum trade size. Facilitators MUST reject a payment whose input is below the
  venue's minimum (`fx_amount_below_minimum`), because it can never settle.
- Quoters MUST show the client the rate, the venue fee and the gas included in the quote before the
  client signs.
- Quoters SHOULD refuse a quote where gas is more than 10% of what the client pays
  (`fx_gas_too_high`), and servers SHOULD NOT offer `fx` for amounts where that is likely. On
  Ethereum mainnet this makes `fx` suited to payments of a few dollars and up. Sub-cent
  micropayments need a low-fee network or a batched venue method.

## Venues

The scheme does not name a venue. Each network document defines one or more
`assetTransferMethod` values, and each method names one venue and states **who can execute a
settlement**. A server MAY list several `fx` entries in `accepts`, one per venue, and the client
picks one.

A venue method MUST meet the core properties using only the client's signature and the venue's
on-chain checks. It MUST NOT require the client to trust the facilitator or the venue's
off-chain service with funds. A venue whose settlement can only be executed by its own operator
(for example an executor role on the settlement contract) is allowed, but its network document
MUST say so, so servers understand that the venue operator can delay or refuse a payment, while
still being unable to redirect it.

## `PaymentRequirements.extra`

| Field                 | Type       | Required | Description                                                                                           |
| --------------------- | ---------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `assetTransferMethod` | `string`   | Optional | Network-specific method used to authorize the swap. Defaults per network document.                    |
| `acceptedAssets`      | `string[]` | Optional | Input tokens the server is willing to accept. Omitted means any token the venue can route to `asset`. |
| `quoteUrl`            | `string`   | Optional | URL of a quote endpoint that returns an authorization ready to sign for a given input token.          |

Network documents MAY add fields (for example, the venue's contract addresses).

## SettlementResponse

`fx` adds an optional `extra.fx` object to the standard `SettlementResponse`:

| Field          | Type     | Description                                                |
| -------------- | -------- | ---------------------------------------------------------- |
| `inputAsset`   | `string` | Token taken from the client.                               |
| `inputAmount`  | `string` | Atomic units taken from the client.                        |
| `outputAmount` | `string` | Atomic units of `asset` delivered to `payTo` (≥ `amount`). |

## Error codes

In addition to the core error codes and any network-specific ones, `fx` defines:

- `fx_amount_below_minimum`: the input is below the venue's minimum trade size.
- `fx_gas_too_high`: the quoter refused because gas is too large a share of the payment.
- `fx_quote_expired`: the venue's quote or the signed deadline expired before settlement.
- `fx_no_liquidity`: the venue could not fill within the signed bounds.
- `fx_address_blocked`: the payer or `payTo` failed the facilitator's sanctions screening.

## Security Considerations

- **Facilitator trust.** Properties 1 to 4 are enforced by the signed authorization and the
  venue's on-chain checks. A malicious facilitator can refuse or delay a payment. It cannot
  redirect it, take more than the cap, or deliver less than `amount`.
- **Venue operator.** Where only the venue's operator can execute settlement, that operator has
  the same power as a facilitator: it can refuse or delay, not redirect.
- **Price risk.** The client accepts the quote's rate when it signs. The short deadline limits how
  far the market can move against either side.
- **Replay.** Single-use nonces stop one authorization from paying twice.
- **Sanctions.** Facilitators SHOULD screen the payer and `payTo` against sanctions lists before
  verify succeeds, and fail closed if screening is unavailable.
- **Venue risk.** The server relies on the venue's settlement contract to enforce Property 1.
  Servers SHOULD only accept venues whose contracts are audited, and SHOULD confirm delivery on
  chain (a transfer of `asset` to `payTo` in the settlement transaction) when they cannot trust
  the facilitator's report.

## Network-Specific Implementation

- EVM chains: see [`scheme_fx_evm.md`](./scheme_fx_evm.md)
