import { GatewayError } from "./errors.js";
import type { Oracle } from "./oracle.js";
import type { QuoteCache } from "./quote-cache.js";
import type { SeraMcpClient } from "./sera-mcp-client.js";

/**
 * Max currency pairs per `/rates` (and the MCP `rates` tool) request. Each pair
 * fans out to one upstream sera-mcp call, so an uncapped list on an
 * unauthenticated endpoint is a request-amplification / DoS vector (one HTTP
 * request → N upstream RPCs). 20 comfortably covers real agent use.
 */
const MAX_PAIRS = 20;

export interface RatesItem {
  pair: string;
  mid_rate: string;
  bid: string;
  ask: string;
  timestamp: string;
  /** Always true: an indication for display, never an executable price. */
  reference_only: true;
  /** Oracle host, or "sera" when the rate is Sera's own /fx/rate. */
  source: string;
  /** Peg check per stablecoin in the pair. The rate assumes each is worth its fiat. */
  peg?: Record<string, { status: "passed" | "unverified"; deviation_pct?: string }>;
}

export interface CorridorsItem {
  from_currency: string;
  to_currency: string;
  liquidity_depth: string;
}

export interface QuoteResult {
  amount_out: string;
  mid_rate: string;
  network_cost: string;
  quote_id: string;
  expires_at: string;
}

export interface SettleResult {
  typed_data: unknown;
}

interface SeraFxRate {
  base: string;
  quote: string;
  rate: string | number;
  bid?: string | number;
  ask?: string | number;
  source?: string;
  timestamp?: string;
}

interface SeraCurrency {
  symbol: string;
  fiat_currency?: string;
  fiat?: string;
  address?: string;
  decimals?: number;
  policy_allowed?: boolean;
}

interface SeraQuote {
  uuid: string;
  route_params: Record<string, unknown>;
  fee_breakdown?: { gas_cost_usd?: string; gas_cost_from_token?: string };
  expires_at?: number;
  permit?: unknown;
  amount_out?: string;
  min_output?: string;
  mid_rate?: string;
}

function parsePair(pair: string): { base: string; quote: string } {
  const [base, quote] = pair.split("/").map((s) => s.trim());
  // A malformed pair is caller input, not an upstream fault → 400, not 502.
  if (!base || !quote) throw new GatewayError(400, `invalid pair "${pair}" — expected BASE/QUOTE`);
  return { base, quote };
}

function asString(v: unknown): string {
  return typeof v === "string" ? v : v == null ? "" : String(v);
}

const DECIMAL = /^-?\d+(\.\d+)?$/;

/**
 * Exact product of two decimal strings via BigInt — avoids float artifacts like
 * `0.1 * 3 = 0.30000000000000004` in the quoted amount_out. Inputs must match
 * DECIMAL; callers validate first.
 */
export function mulDecimal(a: string, b: string): string {
  const parse = (s: string) => {
    const neg = s.startsWith("-");
    const [int, frac = ""] = s.replace(/^[+-]/, "").split(".");
    return { digits: BigInt(int + frac || "0"), scale: frac.length, neg };
  };
  const x = parse(a.trim());
  const y = parse(b.trim());
  const product = x.digits * y.digits;
  const negative = x.neg !== y.neg && product !== 0n;
  const scale = x.scale + y.scale;
  let s = product.toString();
  if (scale > 0) {
    s = s.padStart(scale + 1, "0");
    const int = s.slice(0, s.length - scale);
    const frac = s.slice(s.length - scale).replace(/0+$/, "");
    s = frac ? `${int}.${frac}` : int;
  }
  return (negative ? "-" : "") + s;
}

export function makeHandlers(mcp: SeraMcpClient, cache: QuoteCache, oracle?: Oracle) {
  async function seraRate(base: string, quote: string): Promise<RatesItem> {
    const r = await mcp.callTool<SeraFxRate>("sera.get_fx_rate", { base, quote });
    return {
      pair: `${base}/${quote}`,
      mid_rate: asString(r.rate),
      bid: asString(r.bid ?? r.rate),
      ask: asString(r.ask ?? r.rate),
      timestamp: r.timestamp ?? new Date().toISOString(),
      reference_only: true,
      source: "sera",
    };
  }

  async function listTokens(): Promise<SeraCurrency[]> {
    // sera-mcp `list_currencies` returns
    //   { count, policy_allowed_symbols, tokens: [{ symbol, fiat_currency, … }] }
    // — the list is under `tokens`. Read that; fall back to `currencies` / a bare
    // array defensively so a future shape change doesn't silently empty this out.
    const list = await mcp.callTool<Record<string, unknown> | SeraCurrency[]>(
      "sera.list_currencies",
      {},
    );
    return Array.isArray(list)
      ? list
      : ((list?.tokens ?? list?.currencies ?? []) as SeraCurrency[]);
  }

  /** Token symbol → fiat. Empty if Sera can't list tokens; the oracle has its own list. */
  async function tokenFiats(): Promise<Map<string, string>> {
    const tokens = await listTokens().catch(() => []);
    const out = new Map<string, string>();
    for (const t of tokens) {
      const fiat = t?.fiat_currency ?? t?.fiat;
      if (t?.symbol && fiat) out.set(t.symbol.toUpperCase(), fiat);
    }
    return out;
  }

  /** Oracle first; Sera's own rate when the oracle has none for this pair. */
  async function oracleRate(from: Oracle, base: string, quote: string): Promise<RatesItem> {
    const pair = `${base}/${quote}`;
    const r = await from.rate(base, quote, tokenFiats);
    if (r.kind === "rate") {
      // The oracle's settlement rate is a remittance payout, not an order book,
      // so there is no bid/ask to report: both equal the mid.
      return {
        pair,
        mid_rate: r.mid,
        bid: r.mid,
        ask: r.mid,
        timestamp: r.timestamp,
        reference_only: true,
        source: from.source,
        ...(r.peg ? { peg: r.peg } : {}),
      };
    }
    if (r.kind === "unknown") throw new GatewayError(400, `${pair}: ${r.message}`);
    if (r.kind === "off_peg") throw new GatewayError(503, `${pair}: ${r.message}`);
    try {
      return await seraRate(base, quote);
    } catch (e) {
      if (e instanceof GatewayError && e.status === 429) throw e;
      throw new GatewayError(503, `${pair}: ${r.message}`, 60);
    }
  }

  async function rates(pairs: string[]): Promise<RatesItem[]> {
    // Normalize, drop blanks, and dedupe before we fan out to the upstream.
    const unique = [...new Set(pairs.map((p) => p.trim()).filter(Boolean))];
    if (unique.length === 0) throw new GatewayError(400, "at least one pair is required");
    if (unique.length > MAX_PAIRS) {
      throw new GatewayError(400, `too many pairs (max ${MAX_PAIRS}); received ${unique.length}`);
    }
    const out = await Promise.all(
      unique.map(async (p) => {
        const { base, quote } = parsePair(p);
        return oracle ? oracleRate(oracle, base, quote) : seraRate(base, quote);
      }),
    );
    return out;
  }

  async function corridors(): Promise<CorridorsItem[]> {
    const items = await listTokens();
    const symbols = [...new Set(items.map((c) => c?.symbol).filter(Boolean))];
    const out: CorridorsItem[] = [];
    for (const from of symbols) {
      for (const to of symbols) {
        if (from === to) continue;
        out.push({ from_currency: from, to_currency: to, liquidity_depth: "available" });
      }
    }
    return out;
  }

  async function quote(args: {
    from_token: string;
    to_token: string;
    amount: string;
  }): Promise<QuoteResult> {
    const { from_token, to_token, amount } = args;
    // A bad amount is caller input (400) — validate before any upstream RPC.
    if (!DECIMAL.test(amount.trim())) {
      throw new GatewayError(400, "amount must be a decimal number");
    }
    if (Number(amount) <= 0) {
      throw new GatewayError(400, "amount must be greater than zero");
    }
    const rate = await mcp.callTool<SeraFxRate>("sera.get_fx_rate", {
      base: from_token,
      quote: to_token,
    });
    const rateStr = asString(rate.rate).trim();
    // A bad upstream rate is our fault (502).
    if (!DECIMAL.test(rateStr)) {
      throw new Error("sera-mcp returned a non-numeric rate");
    }
    const amount_out = mulDecimal(amount.trim(), rateStr);
    const reservation = cache.issue({ from_token, to_token, amount });
    return {
      amount_out,
      mid_rate: asString(rate.rate),
      network_cost: "0",
      quote_id: reservation.quote_id,
      expires_at: reservation.expires_at,
    };
  }

  async function settle(args: { quote_id: string; signer: string }): Promise<SettleResult> {
    const original = cache.lookup(args.quote_id);
    if (!original) {
      // Unknown/expired quote is a caller-recoverable condition → 404, not 502.
      throw new GatewayError(
        404,
        `quote_id ${args.quote_id} unknown or expired — call /quote again`,
      );
    }
    const prepared = await mcp.callTool<SeraQuote>("sera.prepare_swap", {
      from: original.from_token,
      to: original.to_token,
      from_amount: original.amount,
      owner_address: args.signer,
      recipient: args.signer,
    });
    return { typed_data: prepared.route_params };
  }

  /**
   * Generic passthrough for the keyless read/analytics tools declared in
   * proxy-tools.ts. Validation happened at the edge (Zod shape) for both the
   * REST route and the MCP tool; here we just forward to the upstream sera-mcp
   * tool. Upstream errors surface exactly like the bespoke handlers (429 throttle
   * → GatewayError, anything else → 502).
   */
  async function proxy(upstream: string, args: Record<string, unknown>): Promise<unknown> {
    return mcp.callTool(upstream, args);
  }

  return { rates, corridors, quote, settle, proxy };
}

export type Handlers = ReturnType<typeof makeHandlers>;
