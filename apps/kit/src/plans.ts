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

/** Minta: "pay me" link or QR. */
export interface PaymentRequest {
  kind: "request";
  v: 1;
  /** Who is asking, shown to the payer. */
  name: string;
  payTo: string;
  currency: string;
  receive: string;
  /** Fixed amount; omit to let the payer type one. */
  amount?: string;
  note?: string;
  fromBlock?: string;
}

/** Bayar Pukal: pay many people or suppliers in one run. */
export interface BulkPay {
  kind: "bulk";
  v: 1;
  title: string;
  payWith: string;
  rows: { name: string; address: string; currency: string; amount: string; reference?: string }[];
}

/** Duit Raya: gift money to a list of people, with a greeting each can open. */
export interface GiftRun {
  kind: "gift";
  v: 1;
  occasion: string;
  from: string;
  message: string;
  payWith: string;
  people: { name: string; address: string; currency: string; amount: string }[];
}

/** The card a gift recipient opens. */
export interface GiftCard {
  kind: "gift-card";
  v: 1;
  occasion: string;
  from: string;
  to: string;
  message: string;
  amount: string;
  currency: string;
  tx?: string;
}

/** Kutu: rotating savings. Each round everyone pays that round's collector. */
export interface KutuGroup {
  kind: "kutu";
  v: 1;
  name: string;
  currency: string;
  receive: string;
  /** Each member's contribution per round. */
  amount: string;
  /** Day of month the round is due. */
  day: number;
  /** ISO month of round 1, e.g. "2027-01". */
  start: string;
  /** In collection order. */
  members: { name: string; address: string }[];
  fromBlock?: string;
}

/** Derma: a donation or tip page. */
export interface DonationPage {
  kind: "donate";
  v: 1;
  name: string;
  about: string;
  payTo: string;
  currency: string;
  receive: string;
  presets: string[];
  goal?: string;
  fromBlock?: string;
}

/** Yuran: pay a fee to an institution, with a reference and a receipt. */
export interface FeeBill {
  kind: "fee";
  v: 1;
  institution: string;
  payTo: string;
  currency: string;
  receive: string;
  amount: string;
  reference: string;
  student?: string;
  description?: string;
  due?: string;
}

/** Tabung: a savings goal kept in the user's own wallet. */
export interface SavingsGoal {
  kind: "goal";
  v: 1;
  name: string;
  currency: string;
  target: string;
  by?: string;
}

/** Kutu: round index (0-based) for a date, from the group's start month. */
export function kutuRound(g: Pick<KutuGroup, "start" | "members">, at = new Date()): number {
  const [y, m] = g.start.split("-").map(Number);
  const months = (at.getUTCFullYear() - y) * 12 + (at.getUTCMonth() + 1 - m);
  return Math.max(0, Math.min(g.members.length - 1, months));
}

export type Plan =
  | SplitBill
  | Invoice
  | SendHomeDraft
  | PayrollPlan
  | PaymentRequest
  | BulkPay
  | GiftRun
  | GiftCard
  | KutuGroup
  | DonationPage
  | FeeBill
  | SavingsGoal;
