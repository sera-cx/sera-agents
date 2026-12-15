# sera-guardian

The spending guard behind the Sera assistant, the Privy policy that backs it, and a proof script
that runs the whole path on Sepolia.

The design lives in the Sera Agent architecture doc. This package is the first code for it
(phase 0).

## What is here

| Path                             | What it does                                                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `src/guardian.ts`                | Approval tiers 0 to 3, pre-authorised allowances, the monthly ledger and the 10-minute cancel window. Pure, no I/O. |
| `src/policy.ts`                  | Builds the Privy policy for an allowance: Sera Intents, exact permits and ERC-20 transfers, capped and allowlisted. |
| `src/intent.ts`                  | The Sera `Intent` as EIP-712 typed data, in Privy's and viem's shapes.                                              |
| `scripts/privy-sepolia-proof.ts` | Phase 0 proof against the real Privy and Sera testnet APIs.                                                         |
| `LOCKDOWN.md`                    | Release lockdown for the Sera app and this repo.                                                                    |

## Two layers, on purpose

| Check                                         | Guardian | Privy policy |
| --------------------------------------------- | -------- | ------------ |
| Only Sera's contract and chain                |          | Yes          |
| Only saved recipients                         | Yes      | Yes          |
| Per-payment cap                               | Yes      | Yes          |
| Allowance expiry (90 days at most)            | Yes      | Yes          |
| Monthly budget                                | Yes      | No (1)       |
| New recipients wait 24 hours                  | Yes      | No           |
| 10-minute cancel window                       | Yes      | No           |
| Tiers: tap, strong confirmation, refuse       | Yes      | No           |
| Holds if the Guardian or agent is compromised | No       | Yes          |

(1) Privy aggregations only cover `eth_signTransaction` and `eth_signUserOperation`, over at most
72 hours, so they cannot total Sera Intent signatures over a month.

If the Guardian is bypassed, the worst case is payments to the user's saved recipients, each
under the cap, until the allowance expires or the user revokes the signer. Privy refuses anything
else.

## Who can change what

1. **Policy and signer changes need the user.** The policy's owner is the user's Privy user id, so
   adding a recipient, raising a cap or adding a signer needs the user's own signature. For
   Sera-managed allowances use a 2-of-3 Sera key quorum as owner instead. Never leave a policy
   without an owner: then the app secret alone can change it.
2. **The recipient allowlist is in the Privy policy**, not only in Sera's database, so a database
   write cannot add a payee.
3. **Releases are locked down.** See [LOCKDOWN.md](LOCKDOWN.md).

## Tiers

| Tier | When                                                                                                 | What happens                   |
| ---- | ---------------------------------------------------------------------------------------------------- | ------------------------------ |
| 0    | Balances, quotes, rates, tracking                                                                    | Runs                           |
| 1    | Saved recipient (24 h or older), token allowed, under the cap and the monthly budget                 | Runs after a 10-minute window  |
| 2    | Any payment outside the allowance                                                                    | Needs the user's tap (passkey) |
| 3    | At or above the strong-confirmation amount, or any change to allowance, recipients, signer or policy | Strong confirmation            |
| deny | Recipient flagged by sanctions screening, zero amount                                                | Refused                        |

Amounts are bigint minor units of a reference currency (MYR sen), converted by the caller from a
fresh Sera quote.

```ts
import { AllowanceLedger, evaluate } from "sera-guardian";

const ledger = new AllowanceLedger();
const d = evaluate(
  { kind: "payment", wallet, token: usdc, recipient: mum, amount: 30000n },
  { allowance, ledger, limits: { strongConfirmAbove: 500000n }, now: Date.now() },
);
if (d.tier === 1)
  ledger.queue({
    id,
    allowanceId: allowance.id,
    amount: 30000n,
    recipient: mum,
    token: usdc,
    createdAt: Date.now(),
    releaseAt: d.cancellableUntil!,
  });
```

## Phase 0 proof on Sepolia

Run this on your own machine, with a Privy app you control. It never touches mainnet: it stops if
the Sera API is not on Sepolia.

```bash
npm install
export PRIVY_APP_ID=...            # Privy dashboard
export PRIVY_APP_SECRET=...
export PROOF_RECIPIENT=0x...       # any Sepolia address you control

npm run proof -w sera-guardian -- setup
# send test USDC to the printed wallet (SeraDrip claim() or the testnet app's Claim)
npm run proof -w sera-guardian -- run --dry-run   # signs and checks the deny paths only
npm run proof -w sera-guardian -- run             # also submits the swap to Sera
npm run proof -w sera-guardian -- run --transfer  # also a transfer: needs Sepolia ETH and SERA_API_KEY/SERA_API_SECRET
```

`setup` creates a P-256 key standing in for the user (the wallet and policy owner), a P-256 key for
Sera's signer, a Privy key quorum for it, the policy, and a wallet with Sera's signer attached
under the policy. Keys go to `.privy-proof.json` (mode 0600, gitignored).

`run` checks, and exits non-zero if any check fails:

- Sera returns a quote with the recipient set.
- Sera's signer signs the Intent for the user's wallet, and the signature recovers to that wallet.
- Privy refuses an unsaved recipient, an amount over the cap, and a request with no signer key.
- If the quote carries a permit: changing the policy with Sera's key alone is refused, and with the
  owner's key it is accepted.
- Sera accepts the swap.
- With `--transfer`: Sera's signer signs the transfer that Sera's `/transfer` builds. The policy
  expects a plain ERC-20 `transfer` on the token contract. If Sera routes it through another
  contract, this check fails and the policy needs that contract's ABI instead.

In the app, the user adds Sera's signer from the client instead of `setup`:

```ts
const { addSigners } = useSigners();
await addSigners({
  address: wallet.address,
  signers: [{ signerId: SERA_KEY_QUORUM_ID, policyIds: [policyId] }],
});
```

Check field names against Privy's docs before production:
https://docs.privy.io/controls/policies/overview
