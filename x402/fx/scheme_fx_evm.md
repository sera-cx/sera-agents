# Scheme: `fx` on `EVM`

## Summary

On EVM chains the `fx` scheme is settled by a swap venue that accepts a **signed swap intent**:
the client signs one EIP-712 message that names the input token and cap, the output token,
the minimum output and the recipient. The venue's executor routes and settles the swap
on-chain in one transaction, and the venue's contract enforces every signed field.

This document defines one `assetTransferMethod`, `sera-intent`, settled by
[Sera](https://sera.cx)'s on-chain order book and Smart Order Router (`SeraSOR`). Other intent
venues can add their own method under the same scheme, provided they meet the core properties
in [`scheme_fx.md`](./scheme_fx.md).

| AssetTransferMethod     | Venue                        | Networks                      | Default flow    |
| :---------------------- | :--------------------------- | :---------------------------- | :-------------- |
| `sera-intent` (default) | Sera `SeraSOR.executeIntent` | `eip155:1`, `eip155:11155111` | `authorization` |

With `sera-intent` the venue's relayer pays gas and recovers it inside the quote, so the client
needs no ETH and the facilitator needs no gas wallet and no private key.

**Who can settle.** Any facilitator can verify a `sera-intent` payment and submit it, but only
Sera's executor can execute it: `SeraSOR.executeIntent` is restricted to Sera's `EXECUTOR_ROLE`,
and the Sera API stores the quote that the signature covers. Sera can therefore delay or refuse a
payment, as a facilitator can. It cannot change any signed field.

**Venue methods wanted.** `sera-intent` is the first method, not the only intended one. Other
intent-based venues (for example RFQ or Dutch-auction intent protocols) can be added as further
`assetTransferMethod` values in this document, each with its own payload and verification
section, as long as they meet the core properties.

---

## 1. AssetTransferMethod: `sera-intent`

### 1.1 The signed intent

The client signs Sera's `Intent` struct (EIP-712):

```
domain = { name: "Sera", version: "1", chainId, verifyingContract: <Sera contract> }

Intent(
  address taker,               // the client (payer)
  address inputToken,          // token the client pays with
  address outputToken,         // MUST equal requirements.asset
  uint256 maxInputAmount,      // cap on what the client pays
  uint256 minOutputAmount,     // MUST be >= requirements.amount
  address recipient,           // MUST equal requirements.payTo
  uint256 initialDepositAmount,// exact amount pulled from the client's wallet (0 = pay from Sera vault balance)
  uint256 uuid,                // single-use id
  uint48  deadline             // unix seconds
)
```

`SeraSOR` checks the signature (ECDSA, or EIP-1271 for smart-contract wallets), rejects a reused
`uuid` or a passed `deadline`, enforces `maxInputAmount` and `minOutputAmount` across all route
legs, pays every terminal leg to `recipient`, and reverts the whole transaction otherwise. That
gives core properties 1 to 4.

### 1.2 Getting a quote

The intent is produced by the venue, not constructed by hand. The client (or the facilitator's
`quoteUrl` on its behalf) requests a quote with `recipient = payTo` and `to_token = asset`:

```
POST {seraApi}/swap/quote
{ "from_token": <input>, "to_token": <asset>, "from_amount": <input atomic units>,
  "owner_address": <payer>, "recipient": <payTo>, "expiration": <unix>, "gas_mode": "pay_more" }
→ { "uuid": "<quote id>", "route_params": <Intent>, "permit": <EIP-2612 envelope | null>, "expires_at": <unix> }
```

Sera quotes by input amount. To hit an output target the quoter estimates the input, quotes, and
scales the input up until `route_params.minOutputAmount >= amount`. Quoters SHOULD stop once the
output is within `0.5%` above `amount`; that surplus goes to `payTo`. `gas_mode: "pay_more"`
MUST be used so that gas is charged to the input side and never reduces the delivered output.

The quote's fee breakdown reports the gas charged in the input token. The quoter MUST show the
client the effective rate (`minOutputAmount / maxInputAmount`) and that gas before signing, and
SHOULD refuse with `fx_gas_too_high` when gas exceeds 10% of `maxInputAmount`.

If `permit` is not null, the client also signs the EIP-2612 `Permit` it contains, so the venue
can pull `initialDepositAmount` without a prior `approve` transaction.

### 1.3 `PaymentRequirements`

| Field                       | Value                                                                    |
| --------------------------- | ------------------------------------------------------------------------ |
| `scheme`                    | `"fx"`                                                                   |
| `network`                   | CAIP-2 id of the venue's chain, e.g. `"eip155:11155111"`                 |
| `amount`                    | Amount `payTo` must receive, atomic units of `asset`                     |
| `asset`                     | Output token address                                                     |
| `payTo`                     | Recipient address                                                        |
| `maxTimeoutSeconds`         | Upper bound on the intent's deadline, counted from when the client signs |
| `extra.assetTransferMethod` | `"sera-intent"` (optional, default)                                      |
| `extra.seraApi`             | Base URL of the Sera API that executes the intent                        |
| `extra.sera`                | Sera contract address, the EIP-712 `verifyingContract`                   |
| `extra.acceptedAssets`      | Optional allow-list of input tokens                                      |
| `extra.quoteUrl`            | Optional quote helper (see 1.2)                                          |

**Example `PaymentRequired`:**

```json
{
  "x402Version": 2,
  "resource": { "url": "https://api.example.eu/report", "mimeType": "application/json" },
  "accepts": [
    {
      "scheme": "fx",
      "network": "eip155:11155111",
      "amount": "10000000",
      "asset": "0x08210F9170F89Ab7658F0B5E3fF39b0E03C594D4",
      "payTo": "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
      "maxTimeoutSeconds": 120,
      "extra": {
        "assetTransferMethod": "sera-intent",
        "seraApi": "https://api-testnet.sera.cx/api/v1",
        "sera": "0x83475A1bD98a8DC2DCd507A747e4DC85da241D6e",
        "quoteUrl": "https://x402.sera.cx/fx/quote"
      }
    }
  ]
}
```

### 1.4 `PaymentPayload.payload`

| Field       | Type     | Description                                                                      |
| ----------- | -------- | -------------------------------------------------------------------------------- |
| `quoteId`   | `string` | The venue's quote id (`uuid` from 1.2). Settlement submits this id.              |
| `intent`    | `object` | The `Intent` exactly as signed (all integers as decimal strings).                |
| `signature` | `string` | The client's EIP-712 signature over `intent`.                                    |
| `permit`    | `object` | Optional `{ "signature", "deadline" }` when the quote carried a permit envelope. |

```json
{
  "x402Version": 2,
  "accepted": { "scheme": "fx", "network": "eip155:11155111", "amount": "10000000", "...": "..." },
  "payload": {
    "quoteId": "4f9c1a3e-6a8f-4f0e-9a51-0c1d2e3f4a5b",
    "intent": {
      "taker": "0x857b06519E91e3A54538791bDbb0E22373e36b66",
      "inputToken": "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
      "outputToken": "0x08210F9170F89Ab7658F0B5E3fF39b0E03C594D4",
      "maxInputAmount": "10942113",
      "minOutputAmount": "10021904",
      "recipient": "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
      "initialDepositAmount": "10942113",
      "uuid": "73828612518265362947130581651390120190128211223409110153442405003573594193920",
      "deadline": 1765654321
    },
    "signature": "0x2d6a7588d6acca505cbf0d9a4a227e0c52c6c34008c8e8986a1283259764173608a2ce6496642e377d6da8dbbf5836e9bd15092f9ecab05ded3d6293af148b571c",
    "permit": { "signature": "0x…", "deadline": 1765654321 }
  }
}
```

### 1.5 Verification

The facilitator MUST run these checks, in this order, and MUST NOT write any state:

1. `scheme` is `"fx"`, `network` is supported, and `paymentPayload.accepted` matches
   `paymentRequirements` on `scheme`, `network`, `asset`, `payTo` and `amount`.
2. `intent.outputToken == asset` (case-insensitive). Else `invalid_fx_evm_asset_mismatch`.
3. `intent.recipient == payTo`. Else `invalid_fx_evm_recipient_mismatch`.
4. `intent.minOutputAmount >= amount`. Else `invalid_fx_evm_output_below_amount`.
5. `intent.inputToken != asset`. Else `invalid_fx_evm_same_asset` (use `exact`).
6. If `extra.acceptedAssets` is set, `intent.inputToken` is in it. Else `invalid_fx_evm_input_not_accepted`.
7. `intent.initialDepositAmount <= intent.maxInputAmount`.
8. `now < intent.deadline <= now + maxTimeoutSeconds + 30` (30 s clock skew). Else `invalid_fx_evm_deadline`.
9. The signature is not EIP-6492 wrapped (ends in the `0x6492…6492` magic suffix). Else
   `invalid_fx_evm_undeployed_wallet`. Then the signature recovers to `intent.taker` under the domain above, using `extra.sera` as
   `verifyingContract` and the chain id from `network`. Smart-contract wallets are checked with
   EIP-1271. Else `invalid_fx_evm_signature`.
10. `intent.maxInputAmount` is at least the venue's minimum trade size for `inputToken`
    (`min_trade_amount_raw` from `GET {seraApi}/tokens`). Else `fx_amount_below_minimum`.
11. If the facilitator has chain access: the payer holds enough input. With
    `initialDepositAmount > 0`, the wallet balance of `inputToken` is at least
    `initialDepositAmount`; with `0`, the payer's Sera vault balance is at least
    `maxInputAmount`. Else `insufficient_funds`.
12. The `intent.uuid` has not already been settled by this facilitator.
13. The facilitator SHOULD screen `intent.taker` and `payTo` against sanctions lists (for example
    the Chainalysis Sanctions Oracle on Ethereum mainnet) and fail closed. Else
    `fx_address_blocked`.

The facilitator does not need to re-check the quote against the venue: the venue verifies the
same signature against its own stored copy of the intent at settlement, so a payload whose
`intent` differs from the quote cannot settle.

### 1.6 Settlement

1. Re-run verification.
2. Submit the intent to the venue: `POST {seraApi}/swap` with
   `{ "uuid": quoteId, "signature", "permit_signature"?, "permit_deadline"? }`.
3. Map venue errors: `QUOTE_STALE` and `INTENT_DEADLINE_EXPIRED` → `fx_quote_expired`;
   `SLIPPAGE_EXCEEDED` and `NO_LIQUIDITY` → `fx_no_liquidity`; `INSUFFICIENT_EQUITY` and
   `ALLOWANCE_INSUFFICIENT` → `insufficient_funds`.
4. Sera accepting the intent (`success: true`) is settlement: Sera executes it on-chain within
   the signed bounds. `transaction` is the transaction hash when Sera returns one, otherwise
   `sera:trade:<trade_id>`.
5. Optionally, when a transaction hash is available and the facilitator has chain access, it MAY
   read the receipt and confirm ERC-20 `Transfer` logs of `asset` to `payTo` summing to at least
   `amount`, and report failure if they don't.

**Example `SettlementResponse`:**

```json
{
  "success": true,
  "transaction": "0x5b1e…9c2d",
  "network": "eip155:11155111",
  "payer": "0x857b06519E91e3A54538791bDbb0E22373e36b66",
  "amount": "10021904",
  "extra": {
    "fx": {
      "inputAsset": "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
      "inputAmount": "10942113",
      "outputAmount": "10021904"
    }
  }
}
```

---

## 2. Error codes

In addition to the core error codes, `fx` on EVM defines:

- `invalid_fx_evm_asset_mismatch`
- `invalid_fx_evm_recipient_mismatch`
- `invalid_fx_evm_output_below_amount`
- `invalid_fx_evm_same_asset`
- `invalid_fx_evm_input_not_accepted`
- `invalid_fx_evm_deadline`
- `invalid_fx_evm_signature`
- `invalid_fx_evm_undeployed_wallet`: the signature is EIP-6492 (smart wallet not yet deployed).
  Sera verifies ECDSA and EIP-1271 only, so the wallet must be deployed before paying.

The scheme-wide codes `fx_amount_below_minimum`, `fx_gas_too_high`, `fx_quote_expired` and
`fx_no_liquidity` also apply.

## 3. Security Considerations

1. **No facilitator custody.** The facilitator never holds the client's funds or a signing key
   that can move them. Gas is paid by the venue's relayer. A compromised facilitator can refuse
   or delay payments only.
2. **Recipient and output are signed.** `recipient`, `outputToken` and `minOutputAmount` are in
   the signed struct and enforced by `SeraSOR` across every route leg.
3. **Wallet pull is signed.** `initialDepositAmount` is signed, so the executor cannot pull more
   from the client's wallet than the client agreed to.
4. **Replay.** `uuid` is single-use on-chain, and the venue's quote id is single-use off-chain.
5. **Approvals.** Clients SHOULD use the EIP-2612 permit in the quote, which covers exactly
   `initialDepositAmount`, rather than an unlimited `approve`.
6. **Front-running.** The intent is executed by the venue's executor, not broadcast to a public
   mempool as a swap order, and is fill-or-kill at the signed bounds.
7. **Venue trust.** The server trusts the venue's contracts to enforce these bounds. Sera's
   contracts, including `SeraSOR`, were audited by CertiK (final report 2026-04-30, scope: all
   first-party contracts). Servers that do not trust the facilitator
   SHOULD confirm delivery on chain as in 1.6 step 4.

## Annex: Sera deployments

Read live values from `GET {seraApi}/config`; do not hardcode them.

| Network           | `seraApi`                            | Sera contract (`verifyingContract`)          |
| ----------------- | ------------------------------------ | -------------------------------------------- |
| `eip155:1`        | `https://api.sera.cx/api/v1`         | `0xB5C50C5D5f038404F85970b7f5B7259C4AC0E198` |
| `eip155:11155111` | `https://api-testnet.sera.cx/api/v1` | `0x83475A1bD98a8DC2DCd507A747e4DC85da241D6e` |
