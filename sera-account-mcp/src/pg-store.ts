/** Postgres-backed AccountStore and PaymentLedger. */
import { type Allowance, monthStart } from "sera-guardian";
import type { Sql } from "./db.js";
import type {
  Account,
  AccountStore,
  Contact,
  Payment,
  PaymentLedger,
  PaymentStatus,
  PendingAction,
} from "./deps.js";

const n = (v: unknown) => Number(v);
const big = (v: unknown) => BigInt(String(v).split(".")[0]);

function paymentFromRow(r: Record<string, unknown>): Payment {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    allowanceId: String(r.allowance_id),
    amountRef: big(r.amount_ref),
    fromToken: String(r.from_token),
    toToken: String(r.to_token),
    amountRaw: String(r.amount_raw).split(".")[0],
    recipient: String(r.recipient),
    createdAt: n(r.created_at),
    releaseAt: n(r.release_at),
  };
}

function ledgerOn(sql: Sql): PaymentLedger {
  return {
    async committedThisMonth(a: Allowance, now: number) {
      const { rows } = await sql.query<{ total: unknown }>(
        `SELECT COALESCE(SUM(amount_ref), 0) AS total FROM payments
         WHERE allowance_id = $1 AND created_at >= $2 AND status IN ('queued','sending','released')`,
        [a.id, monthStart(now, a.tzOffsetMinutes)],
      );
      return big(rows[0].total);
    },
    async queue(p: Payment) {
      await sql.query(
        `INSERT INTO payments (id, user_id, allowance_id, amount_ref, from_token, to_token, amount_raw, recipient, created_at, release_at, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'queued')`,
        [
          p.id,
          p.userId,
          p.allowanceId,
          p.amountRef.toString(),
          p.fromToken,
          p.toToken,
          p.amountRaw,
          p.recipient,
          p.createdAt,
          p.releaseAt,
        ],
      );
    },
    async cancel(id, userId, now) {
      const { rows } = await sql.query(
        `UPDATE payments SET status = 'cancelled'
         WHERE id = $1 AND user_id = $2 AND status = 'queued' AND release_at > $3 RETURNING id`,
        [id, userId, now],
      );
      return rows.length === 1;
    },
    async due(now, limit = 50) {
      const { rows } = await sql.query(
        `SELECT * FROM payments WHERE status = 'queued' AND release_at <= $1 ORDER BY release_at, id LIMIT $2`,
        [now, limit],
      );
      return rows.map(paymentFromRow);
    },
    async claim(id) {
      const { rows } = await sql.query(
        `UPDATE payments SET status = 'sending' WHERE id = $1 AND status = 'queued' RETURNING id`,
        [id],
      );
      return rows.length === 1;
    },
    async markReleased(id, ref) {
      await sql.query(
        `UPDATE payments SET status = 'released', result = $2 WHERE id = $1 AND status = 'sending'`,
        [id, ref],
      );
    },
    async markFailed(id, error) {
      await sql.query(
        `UPDATE payments SET status = 'failed', result = $2 WHERE id = $1 AND status IN ('queued','sending')`,
        [id, error.slice(0, 500)],
      );
    },
    async status(id) {
      const { rows } = await sql.query<{ status: PaymentStatus }>(
        `SELECT status FROM payments WHERE id = $1`,
        [id],
      );
      return rows[0]?.status;
    },
  };
}

export class PgStore implements AccountStore {
  readonly ledger: PaymentLedger;
  constructor(private readonly sql: Sql) {
    this.ledger = ledgerOn(sql);
  }

  async account(userId: string): Promise<Account | undefined> {
    const { rows } = await this.sql.query(`SELECT * FROM accounts WHERE user_id = $1`, [userId]);
    const r = rows[0];
    return r
      ? {
          userId: String(r.user_id),
          walletAddress: String(r.wallet_address),
          walletId: r.wallet_id == null ? undefined : String(r.wallet_id),
        }
      : undefined;
  }

  async upsertAccount(a: Account) {
    await this.sql.query(
      `INSERT INTO accounts (user_id, wallet_address, wallet_id, updated_at) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id) DO UPDATE SET wallet_address = EXCLUDED.wallet_address, wallet_id = EXCLUDED.wallet_id, updated_at = EXCLUDED.updated_at`,
      [a.userId, a.walletAddress, a.walletId ?? null, Date.now()],
    );
  }

  async allowance(userId: string): Promise<Allowance | undefined> {
    const { rows } = await this.sql.query(`SELECT * FROM allowances WHERE user_id = $1`, [userId]);
    const r = rows[0];
    if (!r) return undefined;
    const rec = await this.sql.query(`SELECT * FROM allowance_recipients WHERE allowance_id = $1`, [
      r.id,
    ]);
    return {
      id: String(r.id),
      wallet: String(r.wallet),
      monthlyBudget: big(r.monthly_budget),
      perPaymentCap: big(r.per_payment_cap),
      tokens: r.tokens as string[],
      recipients: rec.rows.map((x) => ({
        address: String(x.address),
        label: String(x.label),
        addedAt: n(x.added_at),
      })),
      createdAt: n(r.created_at),
      expiresAt: n(r.expires_at),
      cancelWindowMs: r.cancel_window_ms == null ? undefined : n(r.cancel_window_ms),
      recipientCoolOffMs: r.cool_off_ms == null ? undefined : n(r.cool_off_ms),
      tzOffsetMinutes: r.tz_offset_minutes == null ? undefined : n(r.tz_offset_minutes),
      revoked: Boolean(r.revoked),
    };
  }

  async contacts(userId: string): Promise<Contact[]> {
    const { rows } = await this.sql.query(
      `SELECT * FROM contacts WHERE user_id = $1 ORDER BY label`,
      [userId],
    );
    return rows.map((r) => ({
      id: String(r.id),
      label: String(r.label),
      address: String(r.address),
      addedAt: n(r.added_at),
    }));
  }

  async savePending(a: PendingAction) {
    await this.sql.query(
      `INSERT INTO pending_actions (id, user_id, kind, tier, details, created_at) VALUES ($1,$2,$3,$4,$5,$6)`,
      [a.id, a.userId, a.kind, a.tier, JSON.stringify(a.details), a.createdAt],
    );
  }

  withPaymentLock<T>(userId: string, fn: (ledger: PaymentLedger) => Promise<T>): Promise<T> {
    return this.sql.transaction(async (tx) => {
      await tx.query(`SELECT id FROM allowances WHERE user_id = $1 FOR UPDATE`, [userId]);
      return fn(ledgerOn(tx));
    });
  }
}
