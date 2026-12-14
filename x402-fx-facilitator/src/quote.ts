/**
 * Exact-output quoting on top of Sera's exact-input /swap/quote
 * (scheme_fx_evm.md §1.2). Finds an input amount whose signed
 * minOutputAmount is >= the target, keeping the surplus small.
 */
import type { SeraClient, SeraQuote } from "./sera.js";
import type { PaymentRequirements } from "./types.js";

export interface FxQuoteRequest {
  requirements: PaymentRequirements;
  payer: string;
  inputToken: string;
  /** Initial guess of input atomic units per output atomic unit is learned from a probe. */
  maxAttempts?: number;
  /** Stop once output is within this many bps above target. Default 50 (0.5%). */
  toleranceBps?: number;
  /** Refuse quotes where gas is more than this share of what the payer pays. Default 1000 (10%). */
  maxGasShareBps?: number;
  now?: () => number;
}

export interface FxQuote {
  quoteId: string;
  intent: SeraQuote["route_params"];
  permit: SeraQuote["permit"];
  inputAmount: string;
  outputAmount: string;
  expiresAt: number;
  /** Shown to the payer before signing (scheme_fx.md "Cost disclosure"). */
  cost: {
    /** Output atomic units per 1e6 input atomic units, from the quote. */
    rateMicro: string;
    gasInInputToken?: string;
    gasUsd?: string;
    /** Gas as basis points of inputAmount, when Sera reports gas in the input token. */
    gasShareBps?: number;
  };
}

export class GasTooHighError extends Error {}

/**
 * Gas in input-token atomic units. Sera's live quote (Sepolia, 2026-12) has
 * quote_breakdown.gas_cost_input_token = "1000000" (atomic) while
 * fee_breakdown.gas_cost_from_token = "1.00" (decimal), so prefer the former
 * and only accept an integer string from the latter.
 */
function gasOf(q: SeraQuote): { inInput?: string; usd?: string } {
  const qb = (q.quote_breakdown ?? {}) as Record<string, unknown>;
  const fb = (q.fee_breakdown ?? {}) as Record<string, unknown>;
  const raw = (v: unknown) => (v != null && /^\d+$/.test(String(v)) ? String(v) : undefined);
  const str = (v: unknown) => (v == null ? undefined : String(v));
  return {
    inInput:
      raw(qb.gas_cost_input_token) ?? raw(fb.gas_cost_raw) ?? raw(fb.gas_cost_from_token),
    usd: str(fb.gas_cost_usd) ?? str(qb.gas_cost_usd),
  };
}

export class QuoteError extends Error {}

export async function quoteExactOutput(sera: SeraClient, q: FxQuoteRequest): Promise<FxQuote> {
  const r = q.requirements;
  const target = BigInt(r.amount);
  if (target <= 0n) throw new QuoteError("amount must be > 0");
  const tol = BigInt(q.toleranceBps ?? 50);
  const now = q.now?.() ?? Math.floor(Date.now() / 1000);
  const expiration = now + r.maxTimeoutSeconds;
  const ask = (from: bigint) =>
    sera.quote({
      from_token: q.inputToken,
      to_token: r.asset,
      from_amount: from.toString(),
      owner_address: q.payer,
      recipient: r.payTo,
      expiration,
      gas_mode: "pay_more",
    });

  // Probe with the target itself (stablecoins are within a few orders of magnitude
  // of each other after decimals), then scale by the observed rate.
  let input = target;
  let best: SeraQuote | undefined;
  for (let k = 0; k < (q.maxAttempts ?? 5); k++) {
    const quote = await ask(input);
    const out = BigInt(quote.route_params.minOutputAmount);
    if (out >= target) {
      best = quote;
      if (out * 10_000n <= target * (10_000n + tol)) break;
    }
    if (out === 0n) {
      input *= 10n;
      continue;
    }
    // Next guess: scale so output lands ~tol/2 above target. Round up.
    const want = target * (20_000n + tol);
    const next = (input * want + out * 20_000n - 1n) / (out * 20_000n);
    if (next === input) input += 1n;
    else input = next;
  }
  if (!best)
    throw new QuoteError("could not find an input amount that covers the requested output");
  const inputAmount = BigInt(best.route_params.maxInputAmount);
  const gas = gasOf(best);
  let gasShareBps: number | undefined;
  if (gas.inInput && /^\d+$/.test(gas.inInput) && inputAmount > 0n) {
    gasShareBps = Number((BigInt(gas.inInput) * 10_000n) / inputAmount);
    if (gasShareBps > (q.maxGasShareBps ?? 1000)) {
      throw new GasTooHighError(
        `gas is ${gasShareBps / 100}% of this payment; fx on this network suits larger payments`,
      );
    }
  }
  return {
    quoteId: best.uuid,
    intent: best.route_params,
    permit: best.permit ?? null,
    inputAmount: best.route_params.maxInputAmount,
    outputAmount: best.route_params.minOutputAmount,
    expiresAt: best.expires_at,
    cost: {
      rateMicro: (
        (BigInt(best.route_params.minOutputAmount) * 1_000_000n) /
        inputAmount
      ).toString(),
      gasInInputToken: gas.inInput,
      gasUsd: gas.usd,
      gasShareBps,
    },
  };
}
