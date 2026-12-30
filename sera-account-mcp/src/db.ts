/**
 * Postgres access. `Sql` is the small surface both node-postgres (production)
 * and PGlite (tests and local development) provide.
 */
import type { Pool, PoolClient } from "pg";

export interface Sql {
  query<R = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: R[] }>;
  transaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T>;
}

export function fromPgPool(pool: Pool): Sql {
  const wrapClient = (c: PoolClient): Sql => ({
    query: async (text, params) => ({ rows: (await c.query(text, params as unknown[])).rows }),
    transaction: (fn) => fn(wrapClient(c)),
  });
  return {
    query: async (text, params) => ({ rows: (await pool.query(text, params as unknown[])).rows }),
    async transaction(fn) {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        const out = await fn(wrapClient(c));
        await c.query("COMMIT");
        return out;
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    },
  };
}

interface PGliteLike {
  query<R>(text: string, params?: unknown[]): Promise<{ rows: R[] }>;
  transaction<T>(
    fn: (tx: { query<R>(text: string, params?: unknown[]): Promise<{ rows: R[] }> }) => Promise<T>,
  ): Promise<T>;
}

export function fromPGlite(db: PGliteLike): Sql {
  return {
    query: (text, params) => db.query(text, params),
    transaction: (fn) =>
      db.transaction((tx) => {
        const inner: Sql = { query: (t, p) => tx.query(t, p), transaction: (f) => f(inner) };
        return fn(inner);
      }),
  };
}

/** Idempotent schema. Times are unix milliseconds; money is numeric. */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  user_id        text PRIMARY KEY,
  wallet_address text NOT NULL,
  wallet_id      text,
  updated_at     bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS contacts (
  id       text PRIMARY KEY,
  user_id  text NOT NULL REFERENCES accounts(user_id),
  label    text NOT NULL,
  address  text NOT NULL,
  added_at bigint NOT NULL,
  UNIQUE (user_id, address)
);

CREATE TABLE IF NOT EXISTS allowances (
  id                text PRIMARY KEY,
  user_id           text NOT NULL UNIQUE REFERENCES accounts(user_id),
  wallet            text NOT NULL,
  monthly_budget    numeric NOT NULL,
  per_payment_cap   numeric NOT NULL,
  tokens            text[] NOT NULL,
  created_at        bigint NOT NULL,
  expires_at        bigint NOT NULL,
  cancel_window_ms  bigint,
  cool_off_ms       bigint,
  tz_offset_minutes integer,
  revoked           boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS allowance_recipients (
  allowance_id text NOT NULL REFERENCES allowances(id),
  address      text NOT NULL,
  label        text NOT NULL,
  added_at     bigint NOT NULL,
  PRIMARY KEY (allowance_id, address)
);

CREATE TABLE IF NOT EXISTS payments (
  id           text PRIMARY KEY,
  user_id      text NOT NULL REFERENCES accounts(user_id),
  allowance_id text NOT NULL REFERENCES allowances(id),
  amount_ref   numeric NOT NULL,
  from_token   text NOT NULL,
  to_token     text NOT NULL,
  amount_raw   numeric NOT NULL,
  recipient    text NOT NULL,
  created_at   bigint NOT NULL,
  release_at   bigint NOT NULL,
  status       text NOT NULL CHECK (status IN ('queued','sending','released','cancelled','failed')),
  result       text
);
CREATE INDEX IF NOT EXISTS payments_due ON payments (release_at) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS payments_month ON payments (allowance_id, created_at);

CREATE TABLE IF NOT EXISTS pending_actions (
  id         text PRIMARY KEY,
  user_id    text NOT NULL,
  kind       text NOT NULL,
  tier       integer NOT NULL,
  details    jsonb NOT NULL,
  created_at bigint NOT NULL,
  status     text NOT NULL DEFAULT 'pending'
);
ALTER TABLE pending_actions ADD COLUMN IF NOT EXISTS decided_at bigint;
ALTER TABLE pending_actions ADD COLUMN IF NOT EXISTS result jsonb;
CREATE INDEX IF NOT EXISTS pending_by_user ON pending_actions (user_id, created_at);
CREATE INDEX IF NOT EXISTS payments_by_user ON payments (user_id, created_at);

CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id     text PRIMARY KEY,
  client_name   text NOT NULL,
  redirect_uris text[] NOT NULL,
  created_at    bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_requests (
  id             text PRIMARY KEY,
  client_id      text NOT NULL REFERENCES oauth_clients(client_id),
  redirect_uri   text NOT NULL,
  code_challenge text NOT NULL,
  scope          text NOT NULL,
  state          text,
  resource       text NOT NULL,
  expires_at     bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash      text PRIMARY KEY,
  client_id      text NOT NULL,
  redirect_uri   text NOT NULL,
  code_challenge text NOT NULL,
  scope          text NOT NULL,
  resource       text NOT NULL,
  user_id        text NOT NULL,
  expires_at     bigint NOT NULL,
  used           boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS oauth_refresh_tokens (
  token_hash text PRIMARY KEY,
  client_id  text NOT NULL,
  user_id    text NOT NULL,
  scope      text NOT NULL,
  resource   text NOT NULL,
  expires_at bigint NOT NULL,
  revoked    boolean NOT NULL DEFAULT false
);
`;

export async function migrate(sql: Sql) {
  for (const stmt of SCHEMA.split(";")
    .map((s) => s.trim())
    .filter(Boolean))
    await sql.query(stmt);
}
