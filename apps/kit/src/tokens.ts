import { formatUnits, parseUnits } from "viem";
import type { SeraToken } from "./api";

/** Stablecoins Sera prefers for each fiat currency, best first. */
export const PREFERRED: Record<string, string[]> = {
  USD: ["USDC", "USDT"],
  MYR: ["MYRT", "JMYR"],
  SGD: ["XSGD", "TNSGD", "ESGD"],
  IDR: ["IDRT", "XIDR", "IDRX"],
  PHP: ["PHPC", "PHT", "PHPX"],
  INR: ["TINR", "ARC"],
  THB: ["THBT", "THBK"],
  VND: ["VNDC"],
  EUR: ["EURC", "EURS", "EURE"],
  JPY: ["JPYC", "GYEN"],
  GBP: ["TGBP", "VGBP"],
  AUD: ["AUDD", "AUDF"],
  HKD: ["HKDR", "EHKD"],
  CNH: ["CNHT", "AXCNH"],
};

export function bySymbol(tokens: SeraToken[], symbol: string): SeraToken | undefined {
  const s = symbol.toUpperCase();
  return tokens.find((t) => t.symbol.toUpperCase() === s);
}

/** The preferred stablecoin for a fiat currency, if Sera lists one. */
export function tokenForCurrency(tokens: SeraToken[], currency: string): SeraToken | undefined {
  for (const sym of PREFERRED[currency] ?? []) {
    const t = bySymbol(tokens, sym);
    if (t) return t;
  }
  return tokens.find((t) => t.currency === currency);
}

export function toRaw(amount: string, token: Pick<SeraToken, "decimals">): bigint {
  const clean = amount.replace(/[, ]/g, "");
  if (!/^\d+(\.\d+)?$/.test(clean)) throw new Error(`Not an amount: ${amount}`);
  const [whole, frac = ""] = clean.split(".");
  return parseUnits(`${whole}.${frac.slice(0, token.decimals) || "0"}`, token.decimals);
}

export function fromRaw(raw: bigint | string, token: Pick<SeraToken, "decimals">): string {
  return formatUnits(BigInt(raw), token.decimals);
}

/** 1234.5 → "1,234.50" for display. */
export function money(amount: string | number, dp = 2): string {
  const n = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isFinite(n)) return "–";
  return n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

export const CURRENCY_SYMBOL: Record<string, string> = {
  USD: "$",
  MYR: "RM",
  SGD: "S$",
  IDR: "Rp",
  PHP: "₱",
  INR: "₹",
  THB: "฿",
  VND: "₫",
  EUR: "€",
  JPY: "¥",
  GBP: "£",
  AUD: "A$",
  HKD: "HK$",
  CNH: "¥",
};
