import { describe, expect, it } from "vitest";
import { FxFacilitator } from "../src/facilitator.js";
import { allOf, denylist } from "../src/screening.js";
import { FxEvmClientScheme, FxEvmFacilitatorScheme, FxEvmServerScheme } from "../src/sdk.js";
import {
  EURC,
  fakeSera,
  intent,
  MYRT,
  NETWORK,
  NOW,
  payerAccount,
  request,
  requirements,
  SELLER,
  sign,
  USDC,
  wallet,
} from "./helpers.js";

function fac(screen?: (a: string[]) => Promise<string | null>) {
  const { sera } = fakeSera();
  return new FxFacilitator({ networks: [{ network: NETWORK, sera, screen }], now: () => NOW });
}

describe("sanctions screening", () => {
  it("blocks a listed payer", async () => {
    const r = await fac(denylist([payerAccount.address])).verify(await request());
    expect(r.invalidReason).toBe("fx_address_blocked");
  });

  it("blocks a listed seller", async () => {
    const r = await fac(allOf(denylist([]), denylist([SELLER.toLowerCase()]))).verify(
      await request(),
    );
    expect(r.invalidReason).toBe("fx_address_blocked");
  });

  it("fails closed when screening errors", async () => {
    const r = await fac(async () => {
      throw new Error("rpc down");
    }).settle(await request());
    expect(r).toMatchObject({ success: false, errorReason: "unexpected_verify_error" });
  });

  it("passes clean addresses", async () => {
    expect((await fac(denylist([MYRT])).verify(await request())).isValid).toBe(true);
  });
});

describe("undeployed smart wallets", () => {
  it("rejects EIP-6492 signatures with a clear reason", async () => {
    const sig = (await sign(intent())) + "6492".repeat(16);
    const r = await fac().verify(await request({ signature: sig }));
    expect(r.invalidReason).toBe("invalid_fx_evm_undeployed_wallet");
  });
});

describe("@x402/core SDK adapters", () => {
  it("client scheme builds a payload the facilitator scheme accepts", async () => {
    const { sera } = fakeSera();
    const client = new FxEvmClientScheme({ wallet, sera, payWith: [EURC, USDC] });
    const req = requirements();
    const res = await client.createPaymentPayload(2, req as never);
    const facScheme = new FxEvmFacilitatorScheme(
      new FxFacilitator({ networks: [{ network: NETWORK, sera }] }),
    );
    const payload = { x402Version: 2, accepted: req, payload: res.payload };
    const v = await facScheme.verify(payload as never, req as never);
    expect(v).toMatchObject({ isValid: true, payer: payerAccount.address });
    // EURC is skipped because it is the asset itself.
    expect((res.payload as { intent: { inputToken: string } }).intent.inputToken).toBe(USDC);
    expect(facScheme.getSigners()).toEqual([]);
    expect(facScheme.getExtra(NETWORK)).toMatchObject({ assetTransferMethod: "sera-intent" });
  });

  it("client scheme refuses when no held token is accepted", async () => {
    const { sera } = fakeSera();
    const client = new FxEvmClientScheme({ wallet, sera, payWith: [USDC] });
    const req = requirements({ extra: { acceptedAssets: [MYRT] } });
    await expect(client.createPaymentPayload(2, req as never)).rejects.toThrow(/none of payWith/);
  });

  it("server scheme parses prices in the seller's token and fills extra", async () => {
    const s = new FxEvmServerScheme({
      defaultAsset: { address: EURC, decimals: 6 },
      acceptedAssets: [USDC],
      paymentFlow: "upfront",
    });
    expect(await s.parsePrice("$10.5", NETWORK)).toEqual({
      amount: "10500000",
      asset: EURC,
      extra: {},
    });
    expect(await s.parsePrice(2, NETWORK)).toMatchObject({ amount: "2000000" });
    const enhanced = await s.enhancePaymentRequirements(requirements({ extra: {} }) as never, {
      extra: { seraApi: "https://api-testnet.sera.cx/api/v1" },
    });
    expect(enhanced.extra).toMatchObject({
      assetTransferMethod: "sera-intent",
      acceptedAssets: [USDC],
      paymentFlow: "upfront",
      seraApi: "https://api-testnet.sera.cx/api/v1",
    });
    expect(s.paymentFlows["sera-intent"].supported).toContain("upfront");
  });
});

describe("settlement at the Sera level", () => {
  it("treats Sera's acceptance as settled and uses the trade id when no tx hash is returned", async () => {
    const { sera, calls } = fakeSera({
      swap: () => Response.json({ success: true, trade_id: "t-9" }),
    });
    const f = new FxFacilitator({ networks: [{ network: NETWORK, sera }], now: () => NOW });
    const r = await f.settle(await request());
    expect(r).toMatchObject({ success: true, transaction: "sera:trade:t-9", amount: "10035000" });
    expect(calls.filter((c) => c.path === "/swap")).toHaveLength(1);
  });
});
