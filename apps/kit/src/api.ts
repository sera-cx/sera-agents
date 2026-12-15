// Minimal Sera REST client for apps. Only public endpoints are used:
// tokens, markets, swap quote and swap submit. Funds move only when the
// user's own wallet signs the EIP-712 Intent that /swap/quote returns.
import type { Network } from "./config";

export interface SeraToken {
  address: `0x${string}`;
  symbol: string;
  decimals: number;
  currency: string;
  min_trade_amount_raw: string;
  min_trade_amount: string;
}

export interface Eip712Payload {
  domain: { name: string; version: string; chainId: number; verifyingContract: `0x${string}` };
  primaryType: string;
  types: Record<string, { name: string; type: string }[]>;
  message: Record<string, unknown>;
}

export interface RouteParams {
  taker: `0x${string}`;
  inputToken: `0x${string}`;
  outputToken: `0x${string}`;
  maxInputAmount: string;
  minOutputAmount: string;
  recipient: `0x${string}`;
  initialDepositAmount: string;
  uuid: string;
  deadline: number;
}

export interface SwapQuote {
  uuid: string;
  route_params: RouteParams;
  fee_breakdown?: { gas_cost_usd?: string; gas_cost_from_token?: string };
  quote_breakdown?: {
    input_amount_before_gas: string;
    output_amount_before_gas: string;
    output_amount_after_gas: string;
    gas_cost_input_token: string;
    gas_cost_usd: string;
  };
  expires_at: number;
  permit: null | {
    permit_supported: boolean;
    permit_required: boolean;
    spender: `0x${string}`;
    value_raw: string;
    eip712?: Eip712Payload;
  };
}

export interface QuoteRequest {
  from_token: string;
  to_token: string;
  from_amount: string;
  owner_address: string;
  recipient: string;
  expiration: number;
}

export class SeraError extends Error {
  constructor(
    message: string,
    public readonly code: "no_liquidity" | "http" | "network",
    public readonly status?: number,
  ) {
    super(message);
    this.name = "SeraError";
  }
}

export class SeraClient {
  constructor(readonly network: Network) {}

  private async request<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.network.apiBase}${path}`, {
        method: init?.method ?? "GET",
        headers: init?.body ? { "content-type": "application/json" } : undefined,
        body: init?.body ? JSON.stringify(init.body) : undefined,
        credentials: "omit",
      });
    } catch (e) {
      throw new SeraError(e instanceof Error ? e.message : "Network error", "network");
    }
    const text = await res.text();
    if (!res.ok) {
      if (text.includes("no_liquidity")) {
        throw new SeraError("No liquidity for this pair right now", "no_liquidity", res.status);
      }
      throw new SeraError(`Sera ${res.status}: ${text.slice(0, 200)}`, "http", res.status);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async tokens(): Promise<SeraToken[]> {
    const r = await this.request<{ tokens: SeraToken[] }>("/tokens");
    return r.tokens;
  }

  quote(body: QuoteRequest): Promise<SwapQuote> {
    return this.request<SwapQuote>("/swap/quote", { method: "POST", body });
  }

  submitSwap(body: {
    uuid: string;
    signature: string;
    permit_signature?: string;
    permit_deadline?: number;
  }): Promise<{ success: boolean; trade_id?: string; status?: string }> {
    return this.request("/swap", { method: "POST", body });
  }
}
