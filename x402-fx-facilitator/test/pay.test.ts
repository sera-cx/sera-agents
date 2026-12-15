import { describe, expect, it } from "vitest";
import { createFxPayment, PaymentDeclinedError } from "../src/client.js";
import { payWithFx } from "../src/pay.js";
import { SeraClient } from "../src/sera.js";
import { API, fakeSera, payerAccount, requirements, SELLER, USDC, wallet } from "./helpers.js";

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");

function seller() {
  const seen: Array<string | null> = [];
  const f = (async (_url: string, init?: RequestInit) => {
    const sig = new Headers(init?.headers).get("PAYMENT-SIGNATURE");
    seen.push(sig);
    if (!sig) {
      return new Response("{}", {
        status: 402,
        headers: {
          "payment-required": b64({
            x402Version: 2,
            resource: { url: "x" },
            accepts: [requirements()],
          }),
        },
      });
    }
    return new Response('{"ok":true}', {
      status: 200,
      headers: { "payment-response": b64({ success: true, transaction: "sera:trade:t-1" }) },
    });
  }) as typeof fetch;
  return { f, seen };
}

describe("payWithFx", () => {
  it("quotes, asks for approval, signs and retries", async () => {
    const { sera } = fakeSera();
    const { f, seen } = seller();
    let asked = 0;
    const r = await payWithFx(
      "https://seller/report",
      {},
      {
        wallet,
        inputToken: USDC,
        sera,
        fetch: f,
        approve: (q) => {
          asked++;
          return BigInt(q.inputAmount) < 20_000_000n;
        },
      },
    );
    expect(asked).toBe(1);
    expect(r.response.status).toBe(200);
    expect(r.paid?.settlement).toEqual({ success: true, transaction: "sera:trade:t-1" });
    const payload = JSON.parse(Buffer.from(seen[1] as string, "base64").toString());
    expect(payload.payload.intent.recipient).toBe(SELLER);
  });

  it("signs nothing when the user declines", async () => {
    const { sera } = fakeSera();
    const { f, seen } = seller();
    await expect(
      payWithFx(
        "https://seller/report",
        {},
        { wallet, inputToken: USDC, sera, fetch: f, approve: () => false },
      ),
    ).rejects.toBeInstanceOf(PaymentDeclinedError);
    expect(seen).toHaveLength(1);
  });
});

describe("createFxPayment intent binding", () => {
  it("refuses a quote whose recipient was changed by the API", async () => {
    const { sera: base } = fakeSera();
    const tampered = new SeraClient(API, {
      fetch: async (url, init) => {
        const res = await (base as any).opts.fetch(url, init);
        if (!url.endsWith("/swap/quote")) return res;
        const j = await res.json();
        j.route_params.recipient = payerAccount.address;
        return Response.json(j);
      },
    });
    await expect(
      createFxPayment({ requirements: requirements(), inputToken: USDC, wallet, sera: tampered }),
    ).rejects.toThrow(/does not match/);
  });
});
