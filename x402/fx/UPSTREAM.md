# Upstreaming `fx` to x402

The upstream repo is now `x402-foundation/x402` (`coinbase/x402` redirects). Approved for posting; the issue
is opened from a maintainer's own GitHub account.

## Before submitting

- [x] Settlement model: Sera accepting the signed intent counts as settled (tracked at the sera.cx level).
- [ ] (In progress, not blocking the discussion issue) Legal view on converting currency for third-party payments (MY, SG, EU/MiCA) and on
      sanctions screening in the facilitator.
- [x] Payment size and cost: minimum trade size, gas share limit, cost shown before signing.
- [x] Venue-neutral framing: venues are `assetTransferMethod`s; Sera-only execution stated openly.
- [x] Facilitator hardening: `/fx/quote` rate limit, persistent settle store.
- [x] Sanctions screening (Chainalysis oracle on mainnet, denylist), fail closed.
- [x] `@x402/core` SDK adapters (client, server, facilitator) and a seller example.
- [x] Wallet guidance: EIP-6492 rejected clearly; Privy agent policy in `WALLETS.md`.

The x402 specs guide (`specs/CONTRIBUTING.md`) asks for a discussion before a spec PR. Steps:

1. Open an issue on `x402-foundation/x402` with the text under **Discussion** below.
2. Once maintainers respond, open a PR that adds:
   - `specs/schemes/fx/scheme_fx.md` (copy of [`scheme_fx.md`](./scheme_fx.md))
   - `specs/schemes/fx/scheme_fx_evm.md` (copy of [`scheme_fx_evm.md`](./scheme_fx_evm.md))
   - one line under "Current schemes" in `specs/CONTRIBUTING.md`:
     ``- `fx` - Pays in any token; the server receives an exact amount of the token it asked for``
3. Follow-up PR (optional): a TypeScript mechanism under `typescript/packages/mechanisms/evm` based
   on `x402-fx-facilitator/`.

The two spec files are already in the upstream template format and can be copied as they are.

## Discussion

**Title:** Proposal: `fx` scheme (pay in any token, server receives an exact amount of its token)

**Problem.** With `exact` and `upto`, the client must hold the token the server prices in. Agents
hold one or two stablecoins, while servers outside the US price in EURC, XSGD, MYR stablecoins and
others. Today one side has to pre-convert, or the server has to accept USDC and carry FX risk.

**Approach.** A new scheme, `fx`. `PaymentRequirements` stay the same shape: `asset`, `amount`
and `payTo` describe what the server receives. The client signs an authorization for an atomic swap
whose output token, minimum output and recipient are bound to those fields, and whose input token
and cap are the client's choice. Settlement swaps and delivers in one transaction or reverts.

**Why not an extension of `exact`.** `exact` means the client transfers `amount` of `asset`. In `fx`
the client transfers something else, and `amount` is what the server receives. Different
verification rules and a different trust story (a swap venue) justify a separate scheme id.

**Venue model.** The scheme does not name a venue. Each venue is an `assetTransferMethod` that
must meet the core properties (output, recipient and minimum bound by the client's signature;
input cap; atomic; single use) using only on-chain checks, and must state who can execute
settlement. A server can offer several venues in `accepts`.

**First venue.** EVM, `assetTransferMethod: "sera-intent"`, settled by Sera's on-chain order
book router (CertiK-audited) on Ethereum and Sepolia. Any facilitator can verify and submit, but
only Sera's executor can execute, which the spec states openly: Sera can delay or refuse a
payment, not change it. The relayer pays gas, so the facilitator holds no keys. Settlement is
reported when the venue accepts the signed intent (`transaction` is the tx hash or a venue trade id). We would welcome
other intent venues as additional methods.

**Cost.** A swap costs more to settle than a transfer. The spec requires facilitators to reject
inputs below the venue's minimum and quoters to show rate, fee and gas before signing, and
recommends refusing quotes where gas exceeds 10% of the payment. On Ethereum mainnet `fx` suits
payments of a few dollars and up, not sub-cent calls.

**Reference implementation.** Source-available facilitator (Sera.cx Settlement Licence; free to use and host, swaps settle on Sera) with `/verify`, `/settle`, `/supported`:
https://github.com/sera-cx/sera-agents/tree/main/x402-fx-facilitator
