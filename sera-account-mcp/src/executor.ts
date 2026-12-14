/**
 * Releases tier 1 payments once their cancel window has passed.
 *
 * Each due payment is quoted on Sera, the Intent is signed by Sera's Privy
 * signer under the user's policy, and submitted. If anything fails the payment
 * is marked failed, which returns its value to the month's budget. A payment is
 * never retried automatically: Sera's POST /swap has no idempotency key yet, so
 * a retry after a timeout could pay twice.
 */
import type { AccountStore, QueuedPayment } from "./deps.js";

export interface PaymentExecutor {
  /** Quote, sign and submit. Returns Sera's trade id or tx hash. */
  execute(p: QueuedPayment, walletId: string, walletAddress: string): Promise<string>;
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
  for (const entry of store.ledger.due(now)) {
    // Claim the entry before any network call, so a second worker cannot also
    // send it. With a database this is an UPDATE ... WHERE status = 'queued'.
    store.ledger.markSending(entry.id);
    try {
      const p = await store.payment(entry.id);
      if (!p) throw new Error("payment details missing");
      const acct = await store.account(p.userId);
      if (!acct) throw new Error("account missing");
      const ref = await exec.execute(p, acct.walletId, acct.walletAddress);
      store.ledger.markReleased(entry.id);
      out.push({ id: entry.id, ok: true, ref });
    } catch (e) {
      store.ledger.markFailed(entry.id);
      out.push({ id: entry.id, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}
