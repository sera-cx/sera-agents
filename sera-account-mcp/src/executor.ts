/**
 * Releases tier 1 payments once their cancel window has passed.
 *
 * Each due payment is claimed (queued → sending) before any network call, so
 * two workers never send the same one. It is then quoted on Sera, signed by
 * Sera's Privy signer under the user's policy, and submitted. On failure it is
 * marked failed, which returns its value to the month's budget. A payment is
 * never retried automatically: Sera's POST /swap has no idempotency key yet,
 * so a retry after a timeout could pay twice.
 */
import type { AccountStore, Payment } from "./deps.js";

export interface PaymentExecutor {
  /** Quote, sign and submit. Returns Sera's trade id or tx hash. */
  execute(p: Payment, walletId: string, walletAddress: string): Promise<string>;
}

export interface ReleaseResult {
  id: string;
  ok: boolean;
  ref?: string;
  error?: string;
}

export async function releaseDue(
  store: AccountStore,
  exec: PaymentExecutor,
  now: number,
): Promise<ReleaseResult[]> {
  const out: ReleaseResult[] = [];
  for (const p of await store.ledger.due(now)) {
    if (!(await store.ledger.claim(p.id))) continue;
    try {
      const acct = await store.account(p.userId);
      if (!acct) throw new Error("account missing");
      if (!acct.walletId)
        throw new Error("not a Sera app embedded wallet; Sera's signer cannot sign for it");
      const ref = await exec.execute(p, acct.walletId, acct.walletAddress);
      await store.ledger.markReleased(p.id, ref);
      out.push({ id: p.id, ok: true, ref });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      await store.ledger.markFailed(p.id, error);
      out.push({ id: p.id, ok: false, error });
    }
  }
  return out;
}
