/**
 * Minimal Sera REST client for the endpoints the `fx` scheme needs.
 * Public, no-auth: /config, /swap/quote, /swap. Auth (optional): /fills.
 */
import type { Intent } from "./types.js";

export interface SeraConfig {
  chain_id: number;
  sera_address: string;
  vault_address?: string;
  sor_address?: string;
}

export interface SeraToken {
  symbol: string;
  address: string;
  decimals: number;
  min_trade_amount_raw?: string;
}

export interface SeraQuote {
  uuid: string;
  route_params: Intent;
  permit?: {
    eip712: {
      domain: Record<string, unknown>;
      types: Record<string, Array<{ name: string; type: string }>>;
      primaryType: "Permit";
      message: Record<string, unknown> & { deadline: number };
    };
  } | null;
  expires_at: number;
  [k: string]: unknown;
}

export interface SeraSwapResult {
  success: boolean;
  trade_id?: string;
  status?: string;
  tx_hash?: string;
  transaction_hash?: string;
  [k: string]: unknown;
}

export class SeraApiError extends Error {
  constructor(
    readonly status: number,
    readonly errorCode: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export class SeraClient {
  private config?: Promise<SeraConfig>;
  constructor(
    readonly baseUrl: string,
    private readonly opts: { fetch?: FetchLike; apiKey?: string; timeoutMs?: number } = {},
  ) {}

  private async call<T>(method: string, path: string, body?: unknown, auth = false): Promise<T> {
    const f = this.opts.fetch ?? fetch;
    const headers: Record<string, string> = { accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (auth && this.opts.apiKey) headers.authorization = `Bearer ${this.opts.apiKey}`;
    const res = await f(`${this.baseUrl.replace(/\/$/, "")}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 15_000),
    });
    const text = await res.text();
    let json: any = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { detail: text };
    }
    if (!res.ok) {
      // Sera returns either {detail: "msg", error_code: "X"} or
      // {detail: {success: false, error: "no_liquidity"}} (seen on testnet, 2026-12).
      const d = json?.detail;
      const code =
        json?.error_code ??
        (d && typeof d === "object" ? (d.error_code ?? d.error) : undefined);
      const msg =
        d && typeof d === "object"
          ? String(d.message ?? d.error ?? res.statusText)
          : String(d ?? res.statusText);
      throw new SeraApiError(res.status, code == null ? undefined : String(code), msg);
    }
    return json as T;
  }

  private tokens?: { at: number; p: Promise<SeraToken[]> };

  /** GET /tokens, cached for 10 minutes. */
  getTokens(): Promise<SeraToken[]> {
    const now = Date.now();
    if (!this.tokens || now - this.tokens.at > 600_000) {
      const p = this.call<{ tokens: SeraToken[] }>("GET", "/tokens").then((r) => r.tokens ?? []);
      this.tokens = { at: now, p };
      p.catch(() => {
        this.tokens = undefined;
      });
    }
    return this.tokens.p;
  }

  /** Venue minimum for selling `token`, in atomic units; 0n if Sera lists none. */
  async minTradeRaw(token: string): Promise<bigint> {
    const t = (await this.getTokens()).find((x) => x.address.toLowerCase() === token.toLowerCase());
    return t?.min_trade_amount_raw ? BigInt(t.min_trade_amount_raw) : 0n;
  }

  getConfig(): Promise<SeraConfig> {
    this.config ??= this.call<SeraConfig>("GET", "/config").catch((e) => {
      this.config = undefined;
      throw e;
    });
    return this.config;
  }

  quote(req: {
    from_token: string;
    to_token: string;
    from_amount: string;
    owner_address: string;
    recipient: string;
    expiration: number;
    gas_mode: "pay_more" | "receive_less";
  }): Promise<SeraQuote> {
    return this.call("POST", "/swap/quote", req);
  }

  swap(req: {
    uuid: string;
    signature: string;
    permit_signature?: string;
    permit_deadline?: number;
  }): Promise<SeraSwapResult> {
    return this.call("POST", "/swap", req);
  }

  /** Best-effort lookup of the on-chain tx for a trade. Needs an API key. */
  async findTradeTx(tradeId: string, owner: string): Promise<string | undefined> {
    if (!this.opts.apiKey) return undefined;
    const q = new URLSearchParams({ trade_id: tradeId, owner_address: owner.toLowerCase() });
    const r = await this.call<any>("GET", `/fills?${q}`, undefined, true);
    const rows: any[] = Array.isArray(r) ? r : (r?.fills ?? r?.items ?? []);
    for (const row of rows) {
      const h = row?.tx_hash ?? row?.transaction_hash;
      if (typeof h === "string" && /^0x[0-9a-fA-F]{64}$/.test(h)) return h;
    }
    return undefined;
  }
}

/** Map Sera error codes to x402 `fx` error reasons (scheme_fx_evm.md §1.6). */
export function mapSeraError(e: unknown): string {
  if (e instanceof SeraApiError) {
    switch (e.errorCode?.toUpperCase()) {
      case "QUOTE_STALE":
      case "INTENT_DEADLINE_EXPIRED":
        return "fx_quote_expired";
      case "SLIPPAGE_EXCEEDED":
      case "NO_LIQUIDITY":
        return "fx_no_liquidity";
      case "INSUFFICIENT_EQUITY":
      case "ALLOWANCE_INSUFFICIENT":
        return "insufficient_funds";
    }
    if (e.status === 409 || e.status === 410) return "fx_quote_expired";
  }
  return "unexpected_settle_error";
}
