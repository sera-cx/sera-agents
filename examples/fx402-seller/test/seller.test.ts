import { describe, expect, it } from "vitest";
import { sellerApp } from "../app.js";

const cfg = {
  network: "eip155:11155111",
  asset: "0x08210F9170F89Ab7658F0B5E3fF39b0E03C594D4",
  price: "2000000",
  payTo: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
  facilitatorUrl: "http://fac.test",
  seraApi: "https://api-testnet.sera.cx/api/v1",
};
const pay = Buffer.from(JSON.stringify({ x402Version: 2, payload: {} })).toString("base64");

function fakeFac(results: Record<string, unknown>) {
  const calls: string[] = [];
  const f = (async (url: string) => {
    const path = new URL(url).pathname;
    calls.push(path);
    return Response.json(results[path]);
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("fx402 seller example", () => {
  it("answers 402 with an fx requirement", async () => {
    const r = await sellerApp(cfg).request("/report");
    expect(r.status).toBe(402);
    const pr = JSON.parse(
      Buffer.from(r.headers.get("payment-required") ?? "", "base64").toString(),
    );
    expect(pr.accepts[0]).toMatchObject({ scheme: "fx", amount: "2000000", payTo: cfg.payTo });
  });

  it("verifies, serves, then settles (authorization flow)", async () => {
    const { f, calls } = fakeFac({
      "/verify": { isValid: true },
      "/settle": { success: true, transaction: "0xabc" },
    });
    const r = await sellerApp({ ...cfg, fetch: f }).request("/report", {
      headers: { "payment-signature": pay },
    });
    expect(r.status).toBe(200);
    expect(calls).toEqual(["/verify", "/settle"]);
    expect(r.headers.get("payment-response")).toBeTruthy();
  });

  it("settles first in upfront mode and refuses on failure", async () => {
    const { f, calls } = fakeFac({
      "/settle": { success: false, errorReason: "fx_quote_expired" },
    });
    const r = await sellerApp({ ...cfg, settleFirst: true, fetch: f }).request("/report", {
      headers: { "payment-signature": pay },
    });
    expect(r.status).toBe(402);
    expect(calls).toEqual(["/settle"]);
  });
});
