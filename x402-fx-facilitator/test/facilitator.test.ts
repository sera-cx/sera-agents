import { describe, expect, it } from "vitest";
import type { Chain } from "../src/chain.js";
import { FxFacilitator } from "../src/facilitator.js";
import {
  EURC,
  fakeSera,
  intent,
  MYRT,
  NETWORK,
  NOW,
  otherAccount,
  request,
  requirements,
  SELLER,
  sign,
  USDC,
} from "./helpers.js";

function make(opts: { swap?: (b: any) => Response; chain?: Chain } = {}) {
  const { sera, calls } = fakeSera({ swap: opts.swap });
  const fac = new FxFacilitator({
    networks: [{ network: NETWORK, sera, chain: opts.chain }],
    now: () => NOW,
  });
  return { fac, calls };
}

describe("verify", () => {
  it("accepts a valid USDC → EURC payment", async () => {
    const { fac } = make();
    const r = await fac.verify(await request());
    expect(r).toEqual({ isValid: true, payer: intent().taker });
  });

  const cases: Array<[string, () => Promise<any>, string]> = [
    [
      "recipient",
      async () => request({ intent: intent({ recipient: USDC }) }),
      "invalid_fx_evm_recipient_mismatch",
    ],
    [
      "output token",
      async () => request({ intent: intent({ outputToken: MYRT }) }),
      "invalid_fx_evm_asset_mismatch",
    ],
    [
      "output below amount",
      async () => request({ intent: intent({ minOutputAmount: "9999999" }) }),
      "invalid_fx_evm_output_below_amount",
    ],
    [
      "same asset",
      async () => request({ intent: intent({ inputToken: EURC }) }),
      "invalid_fx_evm_same_asset",
    ],
    [
      "input not accepted",
      async () => request({ req: requirements({ extra: { acceptedAssets: [MYRT] } }) }),
      "invalid_fx_evm_input_not_accepted",
    ],
    [
      "expired",
      async () => request({ intent: intent({ deadline: NOW - 1 }) }),
      "invalid_fx_evm_deadline",
    ],
    [
      "deadline too far",
      async () => request({ intent: intent({ deadline: NOW + 1000 }) }),
      "invalid_fx_evm_deadline",
    ],
    [
      "wrong signer",
      async () => request({ signature: await sign(intent(), otherAccount) }),
      "invalid_fx_evm_signature",
    ],
    [
      "wrong verifyingContract",
      async () => request({ signature: await sign(intent(), undefined, USDC) }),
      "invalid_fx_evm_signature",
    ],
    [
      "tampered intent",
      async () =>
        request({
          intent: intent({ maxInputAmount: "99999999" }),
          signature: await sign(intent()),
        }),
      "invalid_fx_evm_signature",
    ],
    [
      "foreign seraApi",
      async () =>
        request({ req: requirements({ extra: { seraApi: "https://evil.example/api" } }) }),
      "invalid_payment_requirements",
    ],
    [
      "unknown network",
      async () => request({ req: requirements({ network: "eip155:8453" }) }),
      "invalid_network",
    ],
  ];
  for (const [name, build, reason] of cases) {
    it(`rejects ${name}`, async () => {
      const { fac } = make();
      const r = await fac.verify(await build());
      expect(r.isValid).toBe(false);
      expect(r.invalidReason).toBe(reason);
    });
  }

  it("rejects when accepted differs from requirements", async () => {
    const { fac } = make();
    const req = await request();
    req.paymentRequirements = { ...req.paymentRequirements, amount: "20000000" };
    const r = await fac.verify(req);
    expect(r.invalidReason).toBe("invalid_payment_requirements");
  });

  it("checks wallet balance when chain access is configured", async () => {
    const chain = { walletBalance: async () => 1n } as unknown as Chain;
    (chain as any).client = { verifyTypedData: async () => true };
    const { fac } = make({ chain });
    const r = await fac.verify(await request());
    expect(r.invalidReason).toBe("insufficient_funds");
  });
});

describe("settle", () => {
  it("submits quote id + signature to Sera and returns the tx", async () => {
    const { fac, calls } = make();
    const req = await request();
    const r = await fac.settle(req);
    expect(r.success).toBe(true);
    expect(r.transaction).toBe(`0x${"ab".repeat(32)}`);
    expect(r.extra?.fx?.inputAsset).toBe(USDC);
    const swap = calls.find((c) => c.path === "/swap");
    expect(swap?.body).toEqual({ uuid: "q-1", signature: req.paymentPayload.payload.signature });
  });

  it("is idempotent: a second settle does not resubmit", async () => {
    const { fac, calls } = make();
    const req = await request();
    const [a, b] = await Promise.all([fac.settle(req), fac.settle(req)]);
    expect(a).toEqual(b);
    expect(calls.filter((c) => c.path === "/swap")).toHaveLength(1);
    expect((await fac.verify(req)).invalidReason).toBe("invalid_transaction_state");
  });

  it("an invalid payload cannot block the real one", async () => {
    const { fac } = make();
    const bad = await fac.settle(await request({ signature: await sign(intent(), otherAccount) }));
    expect(bad.errorReason).toBe("invalid_fx_evm_signature");
    expect((await fac.settle(await request())).success).toBe(true);
  });

  it("maps Sera QUOTE_STALE to fx_quote_expired", async () => {
    const { fac } = make({
      swap: () => Response.json({ detail: "stale", error_code: "QUOTE_STALE" }, { status: 409 }),
    });
    const r = await fac.settle(await request());
    expect(r).toMatchObject({ success: false, errorReason: "fx_quote_expired" });
  });

  it("forwards the permit signature", async () => {
    const { fac, calls } = make();
    const req = await request();
    (req.paymentPayload.payload as any).permit = { signature: "0x1234", deadline: NOW + 50 };
    await fac.settle(req);
    expect(calls.find((c) => c.path === "/swap")?.body).toMatchObject({
      permit_signature: "0x1234",
      permit_deadline: NOW + 50,
    });
  });

  it("fails closed when on-chain delivery is short", async () => {
    const chain = {
      client: { verifyTypedData: async () => true },
      walletBalance: async () => 10n ** 12n,
      deliveredTo: async () => 9_000_000n,
    } as unknown as Chain;
    const { fac } = make({ chain });
    const r = await fac.settle(await request());
    expect(r).toMatchObject({ success: false, errorReason: "fx_delivery_unconfirmed" });
  });

  it("reports delivered amount from the chain", async () => {
    const chain = {
      client: { verifyTypedData: async () => true },
      walletBalance: async () => 10n ** 12n,
      deliveredTo: async () => 10_040_000n,
    } as unknown as Chain;
    const { fac } = make({ chain });
    const r = await fac.settle(await request());
    expect(r).toMatchObject({ success: true, amount: "10040000", payer: intent().taker });
    expect(SELLER).toBeTruthy();
  });
});
