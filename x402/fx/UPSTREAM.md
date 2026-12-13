# Upstreaming `fx` to coinbase/x402

Not submitted yet. Needs a go-ahead before anything is posted publicly.

The x402 specs guide (`specs/CONTRIBUTING.md`) asks for a discussion before a spec PR. Steps:

1. Open an issue on `coinbase/x402` with the text under **Discussion** below.
2. Once maintainers respond, open a PR that adds:
   - `specs/schemes/fx/scheme_fx.md` (copy of [`scheme_fx.md`](./scheme_fx.md))
   - `specs/schemes/fx/scheme_fx_evm.md` (copy of [`scheme_fx_evm.md`](./scheme_fx_evm.md))
   - one line under "Current schemes" in `specs/CONTRIBUTING.md`:
     `` - `fx` - Pays in any token; the server receives an exact amount of the token it asked for ``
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

**First binding.** EVM, `assetTransferMethod: "sera-intent"`, settled by Sera's audited on-chain
order book router on Ethereum and Sepolia. The relayer pays gas, so the facilitator holds no keys.
The scheme leaves room for other intent venues (each as its own `assetTransferMethod`).

**Reference implementation.** Open source facilitator with `/verify`, `/settle`, `/supported`:
https://github.com/sera-cx/sera-agents/tree/main/x402-fx-facilitator
