/**
 * The Sera app's own API on mcp.sera.cx, under /app/*.
 *
 * Used by the Sera app's screens (fx.sera.cx/ai on the web, the mobile app later):
 * account registration, the Approve screen, and the "Going out soon" list of
 * queued payments. Only Privy access tokens for the Sera app are accepted here,
 * never a "Sign in with Sera" token, so a third-party MCP client cannot approve
 * its own pending actions.
 *
 *   POST /app/account                  register (or look up) the user's Sera wallet
 *   GET  /app/contacts                 saved contacts
 *   GET  /app/pending[?all=1]          actions waiting for the user (all = include decided)
 *   GET  /app/pending/:id              one action
 *   POST /app/pending/:id/decision     { approve: boolean, result?: object }
 *   GET  /app/payments[?status=queued] tier 1 payments
 *   POST /app/payments/:id/cancel      cancel inside the 10-minute window
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Principal } from "./auth.js";
import type { Account, Deps, PaymentStatus, PendingRecord } from "./deps.js";
import { InvalidDecision } from "./pg-store.js";

const MAX_BODY = 16 * 1024;
const ID = "([A-Za-z0-9_-]{1,64})";
const PAYMENT_STATUSES: PaymentStatus[] = ["queued", "sending", "released", "cancelled", "failed"];

export interface AppApiConfig {
  /** Browser origins allowed to call /app/* (e.g. https://fx.sera.cx). */
  origins: string[];
  /** Must accept Privy tokens only. */
  verifyPrivy(authorization: string | undefined): Promise<Principal>;
  /** Finds or creates the user's account row from their Privy wallets. */
  /**
   * Finds or creates the user's account row from their Privy wallets. `claimed` is the wallet
   * address the browser says it signed in with; only a local dev server may trust it.
   */
  resolveAccount(userId: string, claimed?: string): Promise<Account | undefined>;
}

function corsHeaders(cfg: AppApiConfig, req: IncomingMessage): Record<string, string> {
  const origin = req.headers.origin;
  if (!origin || !cfg.origins.includes(origin)) return { Vary: "Origin" };
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "GET, POST",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    total += (c as Buffer).length;
    if (total > MAX_BODY) throw new HttpError(413, "request body too large");
    chunks.push(c as Buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, "invalid JSON body");
  }
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function pendingOut(p: PendingRecord) {
  return {
    id: p.id,
    kind: p.kind,
    tier: p.tier,
    details: p.details,
    status: p.status,
    created_at: new Date(p.createdAt).toISOString(),
    decided_at: p.decidedAt ? new Date(p.decidedAt).toISOString() : undefined,
    result: p.result,
  };
}

function human(raw: string, decimals: number): string {
  const v = BigInt(raw);
  const base = 10n ** BigInt(decimals);
  const frac = (v % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac ? `${v / base}.${frac}` : `${v / base}`;
}

export async function handleApp(
  cfg: AppApiConfig,
  deps: Deps,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<void> {
  const cors = corsHeaders(cfg, req);
  const send = (status: number, body: unknown) => {
    res.writeHead(status, {
      "content-type": "application/json",
      "Cache-Control": "no-store",
      ...cors,
    });
    res.end(JSON.stringify(body));
  };
  const method = req.method ?? "GET";
  if (method === "OPTIONS") {
    res.writeHead(204, cors);
    return void res.end();
  }

  try {
    let user: Principal;
    try {
      user = await cfg.verifyPrivy(req.headers.authorization);
    } catch {
      throw new HttpError(401, "sign in to the Sera app first");
    }
    const path = url.pathname;
    let m: RegExpExecArray | null;

    if (path === "/app/account" && (method === "POST" || method === "GET")) {
      const body =
        method === "POST"
          ? ((await readJson(req)) as { wallet_address?: unknown } | undefined)
          : undefined;
      const claimed = typeof body?.wallet_address === "string" ? body.wallet_address : undefined;
      const acct = await cfg.resolveAccount(user.userId, claimed);
      if (!acct)
        throw new HttpError(
          409,
          "No Ethereum wallet on this sign-in yet. Create one in the Sera app first.",
        );
      return send(200, {
        user_id: acct.userId,
        wallet_address: acct.walletAddress,
        embedded_wallet: Boolean(acct.walletId),
      });
    }

    if (path === "/app/contacts" && method === "GET") {
      const contacts = await deps.store.contacts(user.userId);
      return send(200, {
        contacts: contacts.map((c) => ({
          id: c.id,
          label: c.label,
          address: c.address,
          added_at: new Date(c.addedAt).toISOString(),
        })),
      });
    }

    if (path === "/app/pending" && method === "GET") {
      const all = url.searchParams.get("all") === "1";
      const items = await deps.store.listPending(user.userId, { all });
      return send(200, { items: items.map(pendingOut) });
    }

    m = new RegExp(`^/app/pending/${ID}$`).exec(path);
    if (m && method === "GET") {
      const p = await deps.store.getPending(m[1], user.userId);
      if (!p) throw new HttpError(404, "not found");
      return send(200, pendingOut(p));
    }

    m = new RegExp(`^/app/pending/${ID}/decision$`).exec(path);
    if (m && method === "POST") {
      const b = (await readJson(req)) as { approve?: unknown; result?: unknown } | undefined;
      if (!b || typeof b.approve !== "boolean")
        throw new HttpError(400, "approve (true or false) is required");
      if (b.result !== undefined && (typeof b.result !== "object" || b.result === null))
        throw new HttpError(400, "result must be an object");
      if (b.result !== undefined && JSON.stringify(b.result).length > 2000)
        throw new HttpError(400, "result too large");
      const out = await deps.store.decidePending(
        m[1],
        user.userId,
        b.approve,
        b.result as Record<string, unknown> | undefined,
        deps.now(),
      );
      if (out === "missing") throw new HttpError(404, "not found");
      if (out === "closed") throw new HttpError(409, "already decided");
      return send(200, pendingOut(out));
    }

    if (path === "/app/payments" && method === "GET") {
      const s = url.searchParams.get("status");
      if (s && !PAYMENT_STATUSES.includes(s as PaymentStatus))
        throw new HttpError(400, "unknown status");
      const [items, tokens, contacts] = await Promise.all([
        deps.store.listPayments(user.userId, { status: (s as PaymentStatus) || undefined }),
        deps.sera.tokens(),
        deps.store.contacts(user.userId),
      ]);
      const tok = (a: string) => tokens.find((t) => t.address.toLowerCase() === a.toLowerCase());
      return send(200, {
        items: items.map((p) => {
          const from = tok(p.fromToken);
          const to = tok(p.toToken);
          return {
            id: p.id,
            to: p.recipient,
            label: contacts.find((c) => c.address.toLowerCase() === p.recipient.toLowerCase())
              ?.label,
            amount: from ? human(p.amountRaw, from.decimals) : p.amountRaw,
            token: from?.symbol ?? p.fromToken,
            receive_as: to?.symbol ?? p.toToken,
            created_at: new Date(p.createdAt).toISOString(),
            release_at: new Date(p.releaseAt).toISOString(),
            status: p.status,
            result: p.result,
          };
        }),
      });
    }

    m = new RegExp(`^/app/payments/${ID}/cancel$`).exec(path);
    if (m && method === "POST") {
      const ok = await deps.store.ledger.cancel(m[1], user.userId, deps.now());
      return send(
        200,
        ok
          ? { cancelled: true }
          : {
              cancelled: false,
              message: "Not cancelled: it has already gone, was not queued, or is not yours.",
            },
      );
    }

    throw new HttpError(404, "not found");
  } catch (e) {
    if (e instanceof HttpError) return send(e.status, { error: e.message });
    if (e instanceof InvalidDecision) return send(422, { error: e.message });
    // Answer here, with the CORS headers, so the browser sees the error instead of "Failed to fetch".
    process.stderr.write(
      `[sera-account-mcp] /app request failed: ${e instanceof Error ? (e.stack ?? e.message) : e}\n`,
    );
    return send(500, { error: "Sera couldn't finish this. Try again in a minute." });
  }
}
