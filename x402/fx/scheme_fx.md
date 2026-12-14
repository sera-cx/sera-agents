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

`fx` uses the default `authorization` flow (verify → resource → settle). Because the payment
includes a market quote, the client's authorization is short-lived: its deadline SHOULD NOT
exceed `maxTimeoutSeconds`. Servers whose handlers run longer than the quote can live MAY
advertise `extra.paymentFlow: "upfront"` instead.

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

## `PaymentRequirements.extra`

| Field                 | Type       | Required | Description                                                                                           |
| --------------------- | ---------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `assetTransferMethod` | `string`   | Optional | Network-specific method used to authorize the swap. Defaults per network document.                    |
| `acceptedAssets`      | `string[]` | Optional | Input tokens the server is willing to accept. Omitted means any token the venue can route to `asset`. |
| `quoteUrl`            | `string`   | Optional | URL of a quote endpoint that returns an authorization ready to sign for a given input token.          |

Network documents MAY add fields (for example, the venue's contract addresses).

## SettlementResponse

`fx` adds an optional `fx` object to the standard `SettlementResponse`:

| Field          | Type     | Description                                                |
| -------------- | -------- | ---------------------------------------------------------- |
| `inputAsset`   | `string` | Token taken from the client.                               |
| `inputAmount`  | `string` | Atomic units taken from the client.                        |
| `outputAmount` | `string` | Atomic units of `asset` delivered to `payTo` (≥ `amount`). |

## Security Considerations

- **Facilitator trust.** Properties 1 to 4 are enforced by the signed authorization and the
  venue's on-chain checks. A malicious facilitator can refuse or delay a payment. It cannot
  redirect it, take more than the cap, or deliver less than `amount`.
- **Price risk.** The client accepts the quote's rate when it signs. The short deadline limits how
  far the market can move against either side.
- **Replay.** Single-use nonces stop one authorization from paying twice.
- **Venue risk.** The server relies on the venue's settlement contract to enforce Property 1.
  Servers SHOULD only accept venues whose contracts are audited, and SHOULD confirm delivery on
  chain (a transfer of `asset` to `payTo` in the settlement transaction) when they cannot trust
  the facilitator's report.

## Network-Specific Implementation

- EVM chains: see [`scheme_fx_evm.md`](./scheme_fx_evm.md)
