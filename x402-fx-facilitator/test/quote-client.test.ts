import { describe, expect, it } from "vitest";
import { sumTransfers } from "../src/chain.js";
import { createFxPayment } from "../src/client.js";
import { FxFacilitator } from "../src/facilitator.js";
import { quoteExactOutput } from "../src/quote.js";
import {
  EURC,
  fakeSera,
  NETWORK,
  payerAccount,
  requirements,
  SELLER,
  USDC,
  wallet,
} from "./helpers.js";

describe("quoteExactOutput", () => {
  it("finds an input whose output covers the amount within 0.5%", async () => {
    const { sera } = fakeSera();
    const q = await quoteExactOutput(sera, {
      requirements: requirements(),
      payer: payerAccount.address,
      inputToken: USDC,
    });
    const out = BigInt(q.outputAmount);
    expect(out >= 10_000_000n).toBe(true);
    expect(out <= 10_050_000n).toBe(true);
    expect(q.intent.recipient).toBe(SELLER);
    expect(q.intent.outputToken).toBe(EURC);
  });
});

describe("createFxPayment → verify round trip", () => {
  it("a payer-built payment verifies", async () => {
    const { sera } = fakeSera();
    const payment = await createFxPayment({
      requirements: requirements(),
      inputToken: USDC,
      wallet,
      sera,
    });
    const fac = new FxFacilitator({ networks: [{ network: NETWORK, sera }] });
    const r = await fac.verify({
      x402Version: 2,
      paymentPayload: payment,
      paymentRequirements: requirements(),
    });
    expect(r).toEqual({ isValid: true, payer: payerAccount.address });
  });
});

describe("sumTransfers", () => {
  const topic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const pad = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}`;
  it("sums only asset transfers to payTo", () => {
    const logs = [
      { address: EURC, topics: [topic, pad(USDC), pad(SELLER)], data: "0x05" },
      { address: EURC, topics: [topic, pad(USDC), pad(USDC)], data: "0x07" },
      { address: USDC, topics: [topic, pad(USDC), pad(SELLER)], data: "0x09" },
      { address: EURC.toLowerCase(), topics: [topic, pad(USDC), pad(SELLER)], data: "0x01" },
    ];
    expect(sumTransfers(logs, EURC, SELLER)).toBe(6n);
  });
});
