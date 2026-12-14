import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { FxFacilitator } from "../src/facilitator.js";
import { GasTooHighError, quoteExactOutput } from "../src/quote.js";
import { RateLimiter } from "../src/ratelimit.js";
import { sqliteStore } from "../src/store.js";
import {
  fakeSera,
  intent,
  NETWORK,
  NOW,
  payerAccount,
  request,
  requirements,
  sign,
  USDC,
} from "./helpers.js";

describe("payment size and gas", () => {
  it("verify rejects input below Sera's minimum trade size", async () => {
    const { sera } = fakeSera({ usdcMin: "20000000" });
    const fac = new FxFacilitator({ networks: [{ network: NETWORK, sera }], now: () => NOW });
    expect((await fac.verify(await request())).invalidReason).toBe("fx_amount_below_minimum");
  });

  it("quote reports cost and refuses when gas is over 10% of the payment", async () => {
    const ok = await quoteExactOutput(fakeSera().sera, {
      requirements: requirements(),
      payer: payerAccount.address,
      inputToken: USDC,
    });
    expect(ok.cost.gasShareBps).toBeLessThan(100);
    expect(ok.cost.gasUsd).toBe("0.05");
    expect(Number(ok.cost.rateMicro)).toBeGreaterThan(800_000);

    await expect(
      quoteExactOutput(fakeSera({ gasRaw: 3_000_000n }).sera, {
        requirements: requirements(),
        payer: payerAccount.address,
        inputToken: USDC,
      }),
    ).rejects.toBeInstanceOf(GasTooHighError);
  });
});

describe("/fx/quote hardening", () => {
  it("rate limits per client", async () => {
    const { sera } = fakeSera();
    const backends = [{ network: NETWORK, sera }];
    const app = buildApp(new FxFacilitator({ networks: backends }), backends, {
      quotePerMinute: 2,
    });
    const body = JSON.stringify({
      requirements: requirements(),
      payer: payerAccount.address,
      inputToken: USDC,
    });
    const codes = [];
    for (let k = 0; k < 3; k++)
      codes.push((await app.request("/fx/quote", { method: "POST", body })).status);
    expect(codes).toEqual([200, 200, 429]);
  });

  it("limiter resets each minute", () => {
    let t = 0;
    const l = new RateLimiter(1, () => t);
    expect([l.take("a"), l.take("a"), l.take("b")]).toEqual([true, false, true]);
    t = 60_000;
    expect(l.take("a")).toBe(true);
  });
});

describe("persistent settle store", () => {
  it("a restarted facilitator answers a retry from SQLite without resubmitting", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "fx-")), "state.db");
    const a = fakeSera();
    const fac1 = new FxFacilitator({
      networks: [{ network: NETWORK, sera: a.sera }],
      now: () => NOW,
      store: await sqliteStore(path),
    });
    const req = await request();
    const first = await fac1.settle(req);
    expect(first.success).toBe(true);

    const b = fakeSera();
    const fac2 = new FxFacilitator({
      networks: [{ network: NETWORK, sera: b.sera }],
      now: () => NOW,
      store: await sqliteStore(path),
    });
    expect(await fac2.settle(req)).toEqual(first);
    expect(b.calls.filter((c) => c.path === "/swap")).toHaveLength(0);
    expect((await fac2.verify(req)).invalidReason).toBe("invalid_transaction_state");
  });

  it("does not persist transient errors", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "fx-")), "state.db");
    let fail = true;
    const { sera } = fakeSera({
      swap: () =>
        fail
          ? new Response("boom", { status: 500 })
          : Response.json({ success: true, tx_hash: `0x${"cd".repeat(32)}` }),
    });
    const fac = new FxFacilitator({
      networks: [{ network: NETWORK, sera }],
      now: () => NOW,
      store: await sqliteStore(path),
    });
    const i = intent({ uuid: "777" });
    const req = await request({ intent: i, signature: await sign(i) });
    expect((await fac.settle(req)).success).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    fail = false;
    expect((await fac.settle(req)).success).toBe(true);
  });
});
