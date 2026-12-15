// The shareable "plans" each starter app understands. The app reads a plan
// from the URL fragment; the Sera assistant (via the sera-apps MCP tools) or
// another person builds the same plan and sends the link. Opening a link never
// moves money: the user always reviews and signs in the app.
import { encodeState } from "./link";

export interface SplitBill {
  kind: "split";
  v: 1;
  title: string;
  /** Fiat currency of the bill, e.g. "MYR". */
  currency: string;
  /** Wallet that paid the bill and is paid back. */
  payTo: string;
  /** Stablecoin the payer wants back, e.g. "MYRT". */
  receive: string;
  people: { name: string; share: string }[];
  /** Block height when the bill was made, so receipts can be found on-chain. */
  fromBlock?: string;
}

export interface Invoice {
  kind: "invoice";
  v: 1;
  number: string;
  from: string;
  to: string;
  currency: string;
  receive: string;
  payTo: string;
  items: { description: string; quantity: number; price: string }[];
  due?: string;
  note?: string;
  fromBlock?: string;
}

export interface SendHomeDraft {
  kind: "send-home";
  v: 1;
  recipient: { name: string; address: string; currency: string; receive?: string };
  /** Amount the recipient gets, in their currency. */
  amount?: string;
  payWith?: string;
}

export interface PayrollPlan {
  kind: "payroll";
  v: 1;
  team: string;
  /** Day of month, 1–31. Short months pay on their last day. */
  payday: number;
  payWith: string;
  people: { name: string; address: string; currency: string; receive?: string; amount: string }[];
}

export type Plan = SplitBill | Invoice | SendHomeDraft | PayrollPlan;

export function invoiceTotal(inv: Pick<Invoice, "items">): number {
  return inv.items.reduce((s, i) => s + i.quantity * Number(i.price), 0);
}

export function planLink(baseUrl: string, plan: Plan): string {
  return `${baseUrl.replace(/\/$/, "")}/#${encodeState(plan)}`;
}

/** Next payday on or after `from` (UTC dates). */
export function nextPayday(day: number, from = new Date()): Date {
  const clamp = (y: number, m: number) => {
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m, Math.min(day, last)));
  };
  const today = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const thisMonth = clamp(today.getUTCFullYear(), today.getUTCMonth());
  return thisMonth >= today ? thisMonth : clamp(today.getUTCFullYear(), today.getUTCMonth() + 1);
}

/** Equal split in minor units so shares always add up to the total. */
export function splitEqually(total: string, n: number, dp = 2): string[] {
  const scale = 10 ** dp;
  const cents = Math.round(Number(total) * scale);
  const base = Math.floor(cents / n);
  let rest = cents - base * n;
  return Array.from({ length: n }, () => {
    const c = base + (rest-- > 0 ? 1 : 0);
    return (c / scale).toFixed(dp);
  });
}
