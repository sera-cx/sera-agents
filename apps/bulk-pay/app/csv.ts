import type { BulkPay } from "@sera-apps/kit";
import { isAddress } from "viem";

/** Parse "name,address,currency,amount[,reference]" lines. Header row optional. */
export function parseCsv(text: string): { rows: BulkPay["rows"]; errors: string[] } {
  const rows: BulkPay["rows"] = [];
  const errors: string[] = [];
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    const cells = line.split(",").map((c) => c.trim());
    if (!line.trim() || /^name$/i.test(cells[0])) continue;
    const [name, address, currency, amount, reference] = cells;
    if (
      !name ||
      !isAddress(address ?? "", { strict: false }) ||
      !/^[A-Z]{3}$/.test(currency ?? "") ||
      !(Number(amount) > 0)
    ) {
      errors.push(`Line ${i + 1}: expected name, 0x address, currency (e.g. MYR), amount`);
      continue;
    }
    rows.push({ name, address, currency, amount, reference: reference || undefined });
  }
  return { rows, errors };
}
