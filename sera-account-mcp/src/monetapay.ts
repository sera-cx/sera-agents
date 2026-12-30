/**
 * "Pay me" links, made by MonetaPay (monetapay.to), Sera's checkout.
 *
 * MonetaPay keeps a small account per Sera user, opened on the first link and paid straight into
 * their Sera wallet. This server vouches for who the user is with a shared key, so the user needs no
 * MonetaPay sign-up. The key can make and read links only. It cannot move money.
 */
import type { Account, PaymentRequest, PaymentRequests } from "./deps.js";

/** A problem the user can do something about, in words they can read. */
export class PaymentRequestError extends Error {}

export type Network = "ethereum" | "sepolia";

interface Wire {
  id: string;
  url: string;
  status: string;
  amount: string;
  currency: string;
  note: string | null;
  test: boolean;
  created_at: string;
  expires_at: string | null;
  paid_at: string | null;
}

const out = (w: Wire): PaymentRequest => ({
  id: w.id,
  url: w.url,
  status: w.status,
  amount: w.amount,
  token: w.currency,
  ...(w.note ? { note: w.note } : {}),
  ...(w.test ? { test_money: true } : {}),
  created_at: w.created_at,
  ...(w.expires_at ? { expires_at: w.expires_at } : {}),
  ...(w.paid_at ? { paid_at: w.paid_at } : {}),
});

export class MonetaPay implements PaymentRequests {
  private readonly base: string;
  constructor(
    baseUrl: string,
    private readonly key: string,
    private readonly network: Network,
  ) {
    this.base = `${baseUrl.replace(/\/$/, "")}/api/sera/requests`;
  }

  private async call<T>(url: string, body?: unknown): Promise<T | undefined> {
    const res = await fetch(url, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${this.key}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    const json = (await res.json().catch(() => undefined)) as
      | (T & { error?: { code?: string; message?: string } })
      | undefined;
    if (res.ok && json) return json;
    const { code, message } = json?.error ?? {};
    // "Unknown API endpoint" is also a 404, and means the links are not switched on over there.
    if (res.status === 404 && message === "Payment request not found") return undefined;
    if (message && (res.status === 400 || res.status === 429 || code === "shop_closed"))
      throw new PaymentRequestError(message);
    throw new Error(`MonetaPay answered ${res.status} ${code ?? ""}`.trim());
  }

  async create(
    account: Account,
    r: { amount: string; token: string; note?: string; name?: string },
  ): Promise<PaymentRequest> {
    const w = await this.call<Wire>(this.base, {
      user_id: account.userId,
      wallet_address: account.walletAddress,
      network: this.network,
      amount: r.amount,
      currency: r.token,
      note: r.note,
      name: r.name,
    });
    if (!w) throw new Error("MonetaPay made no link");
    return out(w);
  }

  private query(userId: string, path = "") {
    return `${this.base}${path}?${new URLSearchParams({ user_id: userId, network: this.network })}`;
  }

  async get(userId: string, id: string): Promise<PaymentRequest | undefined> {
    const w = await this.call<Wire>(this.query(userId, `/${encodeURIComponent(id)}`));
    return w && out(w);
  }

  async list(userId: string): Promise<PaymentRequest[]> {
    return ((await this.call<{ data: Wire[] }>(this.query(userId)))?.data ?? []).map(out);
  }
}
