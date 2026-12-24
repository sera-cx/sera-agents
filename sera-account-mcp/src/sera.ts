/** Minimal Sera REST client for the account tools and the executor. */
import type { SeraConfig, SeraIntent } from "sera-guardian";
import type { SeraReads, SeraToken } from "./deps.js";

export class SeraHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface SeraQuote {
  uuid: string;
  route_params: SeraIntent;
  permit?: {
    eip712: {
      domain: Record<string, unknown>;
      types: Record<string, Array<{ name: string; type: string }>>;
      primaryType: string;
      message: Record<string, unknown> & { deadline: number };
    };
  } | null;
  [k: string]: unknown;
}

export class SeraClient implements SeraReads {
  private tokenCache?: { at: number; tokens: SeraToken[] };
  constructor(
    private readonly baseUrl: string,
    private readonly creds?: { key: string; secret: string },
    /** JSON-RPC URL for on-chain balance reads, used when no API key is set. */
    private readonly rpcUrl?: string,
  ) {}

  private async call<T>(
    method: "GET" | "POST",
    path: string,
    opts: { body?: unknown; query?: Record<string, string | undefined>; auth?: boolean } = {},
  ): Promise<T> {
    const url = new URL(this.baseUrl.replace(/\/$/, "") + path);
    for (const [k, v] of Object.entries(opts.query ?? {}))
      if (v !== undefined) url.searchParams.set(k, v);
    const headers: Record<string, string> = { accept: "application/json" };
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    if (opts.auth) {
      if (!this.creds) throw new SeraHttpError(401, "SERA_API_KEY and SERA_API_SECRET are not set");
      headers.authorization = `Bearer ${this.creds.key}:${this.creds.secret}`;
    }
    const res = await fetch(url, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    if (!res.ok)
      throw new SeraHttpError(
        res.status,
        `Sera ${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`,
      );
    return (text ? JSON.parse(text) : {}) as T;
  }

  async tokens(): Promise<SeraToken[]> {
    if (this.tokenCache && Date.now() - this.tokenCache.at < 5 * 60_000)
      return this.tokenCache.tokens;
    const { tokens } = await this.call<{ tokens: SeraToken[] }>("GET", "/tokens");
    this.tokenCache = { at: Date.now(), tokens };
    return tokens;
  }

  config(): Promise<SeraConfig> {
    return this.call("GET", "/config");
  }

  /**
   * The wallet's balances. Sera's /balances needs an API key; without one they
   * are read on-chain (balanceOf for every Sera token, plus ETH for gas).
   */
  balances(owner: string): Promise<unknown> {
    if (this.creds || !this.rpcUrl)
      return this.call<unknown>("GET", "/balances", {
        query: { owner_address: owner.toLowerCase() },
        auth: true,
      });
    return this.chainBalances(owner);
  }

  private async rpc(batch: Array<{ method: string; params: unknown[] }>) {
    const res = await fetch(this.rpcUrl as string, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(batch.map((b, id) => ({ jsonrpc: "2.0", id, ...b }))),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new SeraHttpError(res.status, `balance read failed (RPC ${res.status})`);
    const out = (await res.json()) as Array<{ id: number; result?: string }> | { error?: unknown };
    if (!Array.isArray(out)) throw new SeraHttpError(502, "balance read failed (RPC error)");
    const byId = new Map(out.map((r) => [r.id, r.result]));
    return batch.map((_b, i) => byId.get(i));
  }

  private async chainBalances(owner: string) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(owner)) throw new SeraHttpError(400, "bad wallet address");
    const tokens = await this.tokens();
    const data = `0x70a08231${owner.slice(2).toLowerCase().padStart(64, "0")}`; // balanceOf(owner)
    const results: Array<string | undefined> = [];
    for (let i = 0; i < tokens.length; i += 50) {
      const chunk = tokens.slice(i, i + 50);
      results.push(
        ...(await this.rpc(
          chunk.map((t) => ({ method: "eth_call", params: [{ to: t.address, data }, "latest"] })),
        )),
      );
    }
    const [wei] = await this.rpc([{ method: "eth_getBalance", params: [owner, "latest"] }]);
    const balances = tokens
      .map((t, i) => {
        const hex = results[i];
        const raw = hex && hex !== "0x" ? BigInt(hex) : 0n;
        return { token: t, raw };
      })
      .filter((b) => b.raw > 0n)
      .map(({ token, raw }) => ({
        symbol: token.symbol,
        currency: (token as { currency?: string }).currency,
        amount: formatUnits(raw, token.decimals),
        decimals: token.decimals,
        address: token.address,
      }));
    return {
      source: "chain",
      balances,
      eth_for_fees: formatUnits(wei ? BigInt(wei) : 0n, 18),
      unread: results.filter((r) => r === undefined).length,
    };
  }

  async quote(req: {
    from_token: string;
    to_token: string;
    from_amount: string;
    owner_address: string;
    recipient: string;
  }): Promise<SeraQuote> {
    const { timestamp } = await this.call<{ timestamp: number }>("GET", "/system/time");
    return this.call("POST", "/swap/quote", {
      body: { ...req, expiration: Number(timestamp) + 120, gas_mode: "receive_less" },
    });
  }

  swap(body: {
    uuid: string;
    signature: string;
    permit_signature?: string;
    permit_deadline?: number;
  }) {
    return this.call<{
      success?: boolean;
      trade_id?: string;
      tx_hash?: string;
      [k: string]: unknown;
    }>("POST", "/swap", { body });
  }

  orders(owner: string, tradeId?: string) {
    if (tradeId)
      return this.call<unknown>("GET", `/orders/${encodeURIComponent(tradeId)}`, { auth: true });
    return this.call<unknown>("GET", "/orders", {
      query: { owner_address: owner.toLowerCase() },
      auth: true,
    });
  }
}

/** Raw integer units to a decimal string, trimming trailing zeros. */
export function formatUnits(raw: bigint, decimals: number): string {
  const neg = raw < 0n;
  const v = neg ? -raw : raw;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  const frac = (v % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}
