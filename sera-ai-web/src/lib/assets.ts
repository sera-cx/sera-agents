import type { SeraToken } from "./sera";

/** Which Markets tab a token belongs to. Ondo Global Markets tokens end in "on" (e.g. NVDAon). */
export function assetClass(t: SeraToken): "fx" | "gold" | "stocks" {
  const c = t.currency.toUpperCase();
  if (c === "XAU" || c === "GOLD" || /^(XAUT|PAXG)/i.test(t.symbol)) return "gold";
  if (/^[A-Z.]{1,6}on$/.test(t.symbol) || c === "STOCK" || c === "EQUITY") return "stocks";
  return "fx";
}
