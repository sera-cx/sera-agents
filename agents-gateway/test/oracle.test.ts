import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadEnv } from "../src/env.js";
import { GatewayError } from "../src/errors.js";
import { makeHandlers } from "../src/handlers.js";
import { divDecimal, makeOracle } from "../src/oracle.js";
import { makeQuoteCache } from "../src/quote-cache.js";

const T0 = Date.parse("2026-12-30T12:10:00Z");
const usdRow = (target: string, mid_rate: string, as_of: string, confidence = "high") => ({
  source: "USD",
  target,
  rate: "0",
  mid_rate,
  as_of,
  confidence,
});
const USD = [
  usdRow("SGD", "1.30172500", "2026-12-30T12:05:00Z"),
  usdRow("MYR", "4.16950000", "2026-12-30T12:00:00Z"),
  usdRow("EUR", "0.94268963", "2026-12-30T12:06:00Z"),
  usdRow("IDR", "18497.44021300", "2026-12-30T12:06:00Z"),
  usdRow("BRL", "5.6", "2026-12-30T12:06:00Z", "low"),
];
const PEGS = [
  { code: "USDC", fiat: "USD", status: "passed", deviation_pct: "0.0095" },
  { code: "XSGD", fiat: "SGD", status: "too_few_sources", deviation_pct: "0.0492" },
  { code: "USDP", fiat: "USD", status: "off_peg", deviation_pct: "0.8900" },
];
const TOKENS = [
  { symbol: "USDC", fiat_currency: "USD" },
  { symbol: "XSGD", fiat_currency: "SGD" },
  { symbol: "MYRT", fiat_currency: "MYR" },
  { symbol: "AXCNH", fiat_currency: "CNH" },
];

function setup(opts: { sera?: () => unknown; listFails?: boolean } = {}) {
  const state = { now: T0, down: false, pegsDown: false, fetches: 0, seraCalls: [] as string[] };
  const fetchFn = (async (url: string) => {
    state.fetches++;
    const pegs = url.endsWith("/stablecoins");
    if (state.down || (pegs && state.pegsDown)) return new Response("no", { status: 503 });
    return Response.json(pegs ? PEGS : USD);
  }) as unknown as typeof fetch;
  const mcp = {
    async callTool(name: string) {
      state.seraCalls.push(name);
      if (name === "sera.list_currencies") {
        if (opts.listFails) throw new Error("down");
        return { tokens: TOKENS };
      }
      if (name === "sera.get_fx_rate" && opts.sera) return opts.sera();
      throw new Error("503 Service temporarily unavailable");
    },
    running: () => true,
    shutdown: () => {},
  } as any;
  const oracle = makeOracle("https://oracle.test/", { fetch: fetchFn, now: () => state.now });
  return { state, h: makeHandlers(mcp, makeQuoteCache(), oracle) };
}

const failure = async (p: Promise<unknown>) => {
  const e = await p.then(
    () => null,
    (err) => err,
  );
  expect(e).toBeInstanceOf(GatewayError);
  return e as GatewayError;
};

beforeEach(() => {
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("divDecimal", () => {
  it("keeps 8 decimals, or 8 significant digits below 0.1", () => {
    expect(divDecimal("4.16950000", "1.30172500")).toBe("3.20305748");
    expect(divDecimal("1", "18497.44021300")).toBe("0.000054061534");
    expect(divDecimal("2", "3")).toBe("0.66666667");
    expect(divDecimal("6", "2")).toBe("3");
  });
});

describe("rates from the oracle", () => {
  it("labels the rate as reference only, with its source, age and peg checks", async () => {
    const { h, state } = setup();
    const [r] = await h.rates(["XSGD/MYRT"]);
    expect(r).toEqual({
      pair: "XSGD/MYRT",
      mid_rate: "3.20305748",
      bid: "3.20305748",
      ask: "3.20305748",
      timestamp: "2026-12-30T12:00:00.000Z", // the older leg
      reference_only: true,
      source: "oracle.test",
      peg: {
        XSGD: { status: "unverified", deviation_pct: "0.0492" },
        MYRT: { status: "unverified" },
      },
    });
    expect(state.seraCalls).not.toContain("sera.get_fx_rate");
  });

  it("prices USDC as USD, handles plain fiat and lower case", async () => {
    const { h } = setup();
    const [a, b, c] = await h.rates(["usdc/eur", "SGD/MYR", "USD/USDC"]);
    expect(a.mid_rate).toBe("0.94268963");
    expect(a.peg).toEqual({ USDC: { status: "passed", deviation_pct: "0.0095" } });
    expect(b.mid_rate).toBe("3.20305748");
    expect(b.peg).toBeUndefined();
    expect(c.mid_rate).toBe("1");
  });

  it("fetches each sheet once for many concurrent pairs, then again after the TTL", async () => {
    const { h, state } = setup();
    await Promise.all([h.rates(["USD/SGD", "USD/MYR", "USD/EUR"]), h.rates(["USD/IDR"])]);
    expect(state.fetches).toBe(2);
    state.now += 61_000;
    await h.rates(["USD/SGD"]);
    expect(state.fetches).toBe(4);
  });

  it("refuses an off-peg stablecoin without asking Sera", async () => {
    const { h, state } = setup({ sera: () => ({ rate: "1" }) });
    const e = await failure(h.rates(["USDP/SGD"]));
    expect(e.status).toBe(503);
    expect(e.message).toContain("0.8900% off its USD peg");
    expect(state.seraCalls).not.toContain("sera.get_fx_rate");
  });

  it("rejects an unknown currency as caller input", async () => {
    const e = await failure(setup().h.rates(["DOGE/SGD"]));
    expect(e.status).toBe(400);
  });

  it("does not use a low-confidence row", async () => {
    const e = await failure(setup().h.rates(["USD/BRL"]));
    expect(e.status).toBe(503);
  });

  it("falls back to the oracle's own token list when Sera's is down", async () => {
    const [r] = await setup({ listFails: true }).h.rates(["XSGD/USDC"]);
    expect(r.source).toBe("oracle.test");
  });

  it("marks pegs unverified when only the peg sheet is down", async () => {
    const { h, state } = setup();
    state.pegsDown = true;
    const [r] = await h.rates(["USDC/SGD"]);
    expect(r.peg).toEqual({ USDC: { status: "unverified" } });
  });
});

describe("when the oracle is down or has no rate", () => {
  it("serves the last sheet with its true timestamp, for 10 minutes at most", async () => {
    const { h, state } = setup();
    await h.rates(["USD/SGD"]);
    state.down = true;
    state.now += 9 * 60_000;
    expect((await h.rates(["USD/SGD"]))[0].timestamp).toBe("2026-12-30T12:05:00.000Z");
    state.now += 2 * 60_000;
    expect((await failure(h.rates(["USD/SGD"]))).status).toBe(503);
  });

  it("backs off after a failure and then recovers", async () => {
    const { h, state } = setup();
    state.down = true;
    await failure(h.rates(["USD/SGD"]));
    await failure(h.rates(["USD/SGD"]));
    expect(state.fetches).toBe(2);
    state.down = false;
    state.now += 11_000;
    expect((await h.rates(["USD/SGD"]))[0].mid_rate).toBe("1.301725");
  });

  it("uses Sera's rate, and says so, when the oracle has none", async () => {
    const { h } = setup({ sera: () => ({ rate: "7.1" }) });
    const [r] = await h.rates(["USDC/AXCNH"]);
    expect(r).toMatchObject({ mid_rate: "7.1", source: "sera", reference_only: true });
  });

  it("returns a 503 naming the pair when both fail", async () => {
    const e = await failure(setup().h.rates(["USDC/AXCNH"]));
    expect(e).toMatchObject({ status: 503, retryAfter: 60 });
    expect(e.message).toBe("USDC/AXCNH: no reference rate for CNH right now");
  });
});

describe("quotes", () => {
  it("never take a price from the oracle", async () => {
    const { h, state } = setup();
    await expect(
      h.quote({ from_token: "XSGD", to_token: "USDC", amount: "100" }),
    ).rejects.toThrow();
    expect(state.fetches).toBe(0);
  });
});

describe("ORACLE_API_URL", () => {
  const url = (v?: string) => {
    vi.stubEnv("SERA_MCP_PATH", "/x");
    vi.stubEnv("ORACLE_API_URL", v);
    return loadEnv().oracleUrl;
  };
  it("defaults, overrides, turns off and rejects junk", () => {
    expect(url()).toBe("https://api-staging-oracle.sera.cx");
    expect(url("")).toBe("https://api-staging-oracle.sera.cx");
    expect(url("https://api-oracle.sera.cx")).toBe("https://api-oracle.sera.cx");
    expect(url("off")).toBeUndefined();
    expect(() => url("not a url")).toThrow(/ORACLE_API_URL/);
  });
});
