import { afterEach, describe, expect, it, vi } from "vitest";
import { formatUnits, SeraClient } from "../src/sera.js";

const OWNER = "0x1111111111111111111111111111111111111111";
const TOKENS = [
  {
    symbol: "XSGD",
    address: "0x2222222222222222222222222222222222222222",
    decimals: 6,
    currency: "SGD",
  },
  {
    symbol: "MYRT",
    address: "0x3333333333333333333333333333333333333333",
    decimals: 18,
    currency: "MYR",
  },
];

afterEach(() => vi.unstubAllGlobals());

describe("on-chain balances (no Sera API key)", () => {
  it("formats raw units", () => {
    expect(formatUnits(123456789n, 6)).toBe("123.456789");
    expect(formatUnits(5n * 10n ** 18n, 18)).toBe("5");
    expect(formatUnits(0n, 6)).toBe("0");
  });

  it("reads balanceOf for every token and ETH for fees, keeping non-zero ones", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        if (String(url).endsWith("/tokens")) return Response.json({ tokens: TOKENS });
        const batch = JSON.parse(String(init?.body)) as Array<{
          id: number;
          method: string;
          params: Array<{ to?: string }>;
        }>;
        return Response.json(
          batch.map((b) => ({
            jsonrpc: "2.0",
            id: b.id,
            result:
              b.method === "eth_getBalance"
                ? `0x${(10n ** 17n).toString(16)}`
                : b.params[0].to === TOKENS[0].address
                  ? `0x${(123_456_000000n).toString(16)}`
                  : "0x0",
          })),
        );
      }),
    );
    const c = new SeraClient(
      "https://api-testnet.sera.cx/api/v1",
      undefined,
      "https://rpc.example",
    );
    const out = (await c.balances(OWNER)) as {
      source: string;
      eth_for_fees: string;
      balances: unknown[];
    };
    expect(out.source).toBe("chain");
    expect(out.eth_for_fees).toBe("0.1");
    expect(out.balances).toEqual([
      {
        symbol: "XSGD",
        currency: "SGD",
        amount: "123456",
        decimals: 6,
        address: TOKENS[0].address,
      },
    ]);
  });

  it("still uses Sera's /balances when an API key is set", async () => {
    const f = vi.fn(async () => Response.json({ balances: [] }));
    vi.stubGlobal("fetch", f);
    await new SeraClient(
      "https://api.example/api/v1",
      { key: "k", secret: "s" },
      "https://rpc.example",
    ).balances(OWNER);
    expect(String((f.mock.calls[0] as unknown[])[0])).toContain("/balances?owner_address=");
  });
});
