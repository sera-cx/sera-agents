import { describe, expect, it } from "vitest";
import { mapSeraError, SeraApiError, SeraClient } from "../src/sera.js";

const API = "https://sera.test/api/v1";
const client = (res: Response) => new SeraClient(API, { fetch: async () => res });

describe("Sera error bodies", () => {
  it("reads the nested {detail: {error}} shape Sera's testnet returns", async () => {
    const c = client(
      Response.json({ detail: { success: false, error: "no_liquidity" } }, { status: 400 }),
    );
    const e = await c.swap({ uuid: "u", signature: "0x" }).catch((x) => x);
    expect(e).toBeInstanceOf(SeraApiError);
    expect(e.errorCode).toBe("no_liquidity");
    expect(e.message).toBe("no_liquidity");
    expect(mapSeraError(e)).toBe("fx_no_liquidity");
  });

  it("still reads the flat {detail, error_code} shape", async () => {
    const c = client(
      Response.json({ detail: "stale", error_code: "QUOTE_STALE" }, { status: 400 }),
    );
    const e = await c.swap({ uuid: "u", signature: "0x" }).catch((x) => x);
    expect(e.errorCode).toBe("QUOTE_STALE");
    expect(e.message).toBe("stale");
    expect(mapSeraError(e)).toBe("fx_quote_expired");
  });
});
