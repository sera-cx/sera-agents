import assert from "node:assert/strict";
import { test } from "node:test";
import { assetClass } from "../src/lib/assets.ts";

const tok = (symbol: string, currency: string) => ({
  address: "0x0" as const,
  symbol,
  decimals: 6,
  currency,
});

test("gold and Ondo stock tokens go to their Markets tabs", () => {
  assert.equal(assetClass(tok("XAUT", "XAU")), "gold");
  assert.equal(assetClass(tok("XAUT", "USD")), "gold");
  assert.equal(assetClass(tok("NVDAon", "USD")), "stocks");
  assert.equal(assetClass(tok("USDC", "USD")), "fx");
  assert.equal(assetClass(tok("MYRT", "MYR")), "fx");
});
