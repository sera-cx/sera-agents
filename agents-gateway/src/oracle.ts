/**
 * Client for the Sera FX oracle: fiat mid-market rates for display.
 *
 * Reference data only. Nothing here prices a trade: `/quote` and `/settle` do
 * not use it.
 *
 * It reads two sheets (USD→fiat rates and stablecoin pegs) and computes every
 * pair from them, so upstream traffic is about two requests a minute however
 * many callers there are. The oracle allows 30 quotes a minute per IP, which a
 * per-pair lookup on this public endpoint would exhaust.
 */

const TTL_MS = 60_000;
/** Keep serving the last good sheet this long when a refresh fails. */
const MAX_STALE_MS = 10 * 60_000;
/** After a failed refresh, wait this long before trying again. */
const RETRY_MS = 10_000;
const TIMEOUT_MS = 5_000;

/** "passed": checked by the oracle. "unverified": it could not be checked. */
export type PegStatus = "passed" | "unverified";

export type OracleResult =
  | {
      kind: "rate";
      mid: string;
      /** When the older of the two USD legs was observed. */
      timestamp: string;
      peg?: Record<string, { status: PegStatus; deviation_pct?: string }>;
    }
  | { kind: "off_peg"; message: string }
  | { kind: "unknown"; message: string }
  | { kind: "unavailable"; message: string };

export interface Oracle {
  /** Host the rates come from, reported to callers as `source`. */
  source: string;
  /** `tokenFiats` maps Sera token symbols to their fiat; only called if needed. */
  rate(
    base: string,
    quote: string,
    tokenFiats: () => Promise<Map<string, string>>,
  ): Promise<OracleResult>;
}

interface UsdRow {
  target?: string;
  mid_rate?: string;
  as_of?: string;
  confidence?: string;
}

interface PegRow {
  code?: string;
  fiat?: string;
  status?: string;
  deviation_pct?: string | null;
}

const POSITIVE_DECIMAL = /^(?=.*[1-9])\d+(\.\d+)?$/;

/**
 * a ÷ b for positive decimal strings, rounded to nearest: 8 decimals, or 8
 * significant digits below 0.1 (the oracle's own precision rule).
 */
export function divDecimal(a: string, b: string): string {
  const parse = (s: string) => {
    const [int, frac = ""] = s.split(".");
    return { digits: BigInt(int + frac), scale: frac.length };
  };
  const x = parse(a);
  const y = parse(b);
  const num = x.digits * 10n ** BigInt(y.scale);
  const den = y.digits * 10n ** BigInt(x.scale);
  let scale = 8;
  while (num * 10n ** BigInt(scale - 7) < den) scale++;
  const scaled = (2n * num * 10n ** BigInt(scale) + den) / (2n * den);
  const s = scaled.toString().padStart(scale + 1, "0");
  const frac = s.slice(-scale).replace(/0+$/, "");
  const int = s.slice(0, -scale);
  return frac ? `${int}.${frac}` : int;
}

/** A JSON array endpoint, cached, with one refresh in flight at a time. */
function cachedSheet<T>(url: string, fetchFn: typeof fetch, now: () => number) {
  let rows: T[] | null = null;
  let fetchedAt = 0;
  let retryAt = 0;
  let inflight: Promise<void> | null = null;

  async function refresh() {
    try {
      const res = await fetchFn(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as unknown;
      if (!Array.isArray(body)) throw new Error("expected a JSON array");
      rows = body.filter((r) => r !== null && typeof r === "object") as T[];
      fetchedAt = now();
    } catch (e) {
      retryAt = now() + RETRY_MS;
      process.stderr.write(
        `[agents-gateway] oracle ${url}: ${e instanceof Error ? e.message : e}\n`,
      );
    }
  }

  return async (): Promise<T[] | null> => {
    if ((!rows || now() - fetchedAt >= TTL_MS) && now() >= retryAt) {
      inflight ??= refresh().finally(() => {
        inflight = null;
      });
      await inflight;
    }
    return rows && now() - fetchedAt < MAX_STALE_MS ? rows : null;
  };
}

export function makeOracle(
  baseUrl: string,
  opts: { fetch?: typeof fetch; now?: () => number } = {},
): Oracle {
  const fetchFn = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  const root = baseUrl.replace(/\/+$/, "");
  const usdSheet = cachedSheet<UsdRow>(`${root}/api/rates/usd-fiat`, fetchFn, now);
  const pegSheet = cachedSheet<PegRow>(`${root}/api/rates/stablecoins`, fetchFn, now);

  return {
    source: new URL(root).host,

    async rate(base, quote, tokenFiats) {
      const [usdRows, pegRows] = await Promise.all([usdSheet(), pegSheet()]);
      if (!usdRows) return { kind: "unavailable", message: "the rate oracle is not responding" };

      const usd = new Map(usdRows.map((r) => [r.target, r]));
      const pegs = new Map((pegRows ?? []).map((r) => [r.code, r]));
      const peg: Record<string, { status: PegStatus; deviation_pct?: string }> = {};
      const fiats: string[] = [];

      for (const input of [base, quote]) {
        const code = input.toUpperCase();
        if (code === "USD" || usd.has(code)) {
          fiats.push(code);
          continue;
        }
        const row = pegs.get(code);
        const known = await tokenFiats();
        const fiat = known.get(code) ?? row?.fiat;
        if (!fiat) {
          // A three-letter code may be a fiat the oracle has paused.
          return /^[A-Z]{3}$/.test(code) || known.size === 0
            ? { kind: "unavailable", message: `no reference rate for ${code} right now` }
            : { kind: "unknown", message: `unsupported currency "${input}"` };
        }
        if (row?.status === "off_peg") {
          return {
            kind: "off_peg",
            message: `${code} is trading ${row.deviation_pct ?? "too far"}% off its ${fiat} peg; no reference rate`,
          };
        }
        peg[code] = {
          status: row?.status === "passed" ? "passed" : "unverified",
          ...(row?.deviation_pct ? { deviation_pct: row.deviation_pct } : {}),
        };
        fiats.push(fiat.toUpperCase());
      }

      const legs: string[] = [];
      let oldest = now();
      for (const fiat of fiats) {
        if (fiat === "USD") {
          legs.push("1");
          continue;
        }
        const row = usd.get(fiat);
        const asOf = Date.parse(row?.as_of ?? "");
        if (
          !row ||
          row.confidence !== "high" ||
          !POSITIVE_DECIMAL.test(row.mid_rate ?? "") ||
          !Number.isFinite(asOf)
        ) {
          return { kind: "unavailable", message: `no reference rate for ${fiat} right now` };
        }
        legs.push(row.mid_rate as string);
        oldest = Math.min(oldest, asOf);
      }

      return {
        kind: "rate",
        mid: fiats[0] === fiats[1] ? "1" : divDecimal(legs[1], legs[0]),
        timestamp: new Date(oldest).toISOString(),
        ...(Object.keys(peg).length > 0 ? { peg } : {}),
      };
    },
  };
}
