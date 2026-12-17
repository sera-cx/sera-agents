/** Plain-words currency names and amounts ("US dollars", "RM 200"), not ticker symbols. */
const NAMES: Record<string, string> = {
  USD: "US dollars",
  MYR: "Ringgit",
  SGD: "SG dollars",
  EUR: "Euros",
  GBP: "Pounds",
  IDR: "Rupiah",
  PHP: "Pesos",
  THB: "Baht",
  JPY: "Yen",
  AUD: "Aussie dollars",
  XAU: "Gold",
};

const PREFIX: Record<string, string> = {
  USD: "$",
  MYR: "RM ",
  SGD: "S$",
  EUR: "€",
  GBP: "£",
  IDR: "Rp ",
  PHP: "₱",
  THB: "฿",
  JPY: "¥",
  AUD: "A$",
};

export const currencyName = (code: string) => NAMES[code.toUpperCase()] ?? code.toUpperCase();

export function money(amount: number, code: string): string {
  const n = amount.toLocaleString(undefined, {
    maximumFractionDigits: 2,
    minimumFractionDigits: amount % 1 ? 2 : 0,
  });
  const p = PREFIX[code.toUpperCase()];
  return p ? `${p}${n}` : `${n} ${code.toUpperCase()}`;
}
