import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { FxFacilitator } from "../src/facilitator.js";
import { fakeSera, NETWORK, NOW, payerAccount, request, requirements, USDC } from "./helpers.js";

function app(bearer?: string) {
  const { sera } = fakeSera();
  const backends = [{ network: NETWORK, sera }];
  return buildApp(new FxFacilitator({ networks: backends, now: () => NOW }), backends, { bearer });
}

describe("HTTP", () => {
  it("GET /supported lists fx on Sepolia", async () => {
    const r = await app().request("/supported");
    const j: any = await r.json();
    expect(j.kinds[0]).toMatchObject({ x402Version: 2, scheme: "fx", network: NETWORK });
  });

  it("POST /verify", async () => {
    const r = await app().request("/verify", {
      method: "POST",
      body: JSON.stringify(await request()),
    });
    expect(await r.json()).toMatchObject({ isValid: true });
  });

  it("POST /settle requires the bearer when configured", async () => {
    const a = app("s3cret");
    const body = JSON.stringify(await request());
    expect((await a.request("/settle", { method: "POST", body })).status).toBe(401);
    const ok = await a.request("/settle", {
      method: "POST",
      body,
      headers: { authorization: "Bearer s3cret" },
    });
    expect(await ok.json()).toMatchObject({ success: true });
  });

  it("POST /fx/quote", async () => {
    const r = await app().request("/fx/quote", {
      method: "POST",
      body: JSON.stringify({
        requirements: requirements(),
        payer: payerAccount.address,
        inputToken: USDC,
      }),
    });
    const j: any = await r.json();
    expect(BigInt(j.outputAmount) >= 10_000_000n).toBe(true);
  });

  it("rejects malformed bodies", async () => {
    const r = await app().request("/verify", { method: "POST", body: "{}" });
    expect(r.status).toBe(400);
  });
});
