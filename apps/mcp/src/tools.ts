// Setup tools for the starter apps. The Sera assistant calls these to turn a
// request like "pay my 3 staff on the 25th" into a plan, and hands the user
// the link. The app opens on a review screen; nothing is paid until the user
// signs there. No tool here can move money, read balances or hold keys.
import {
  type Invoice,
  invoiceTotal,
  nextPayday,
  type PayrollPlan,
  planLink,
  type SendHomeDraft,
  type SplitBill,
  splitEqually,
} from "@sera-apps/kit";
import { z } from "zod";
import catalog from "../../catalog.json" with { type: "json" };

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "an 0x wallet address");
const amount = z.string().regex(/^\d+(\.\d{1,6})?$/, "a decimal amount like 3500 or 12.50");
const currency = z
  .string()
  .regex(/^[A-Z]{3}$/, "an ISO currency code like MYR")
  .describe("ISO 4217 code, e.g. MYR, USD, SGD, PHP, IDR");

export const APP_URLS = {
  gaji: process.env.GAJI_URL ?? "https://gaji.sera.cx",
  kongsi: process.env.KONGSI_URL ?? "https://kongsi.sera.cx",
  pulang: process.env.PULANG_URL ?? "https://pulang.sera.cx",
  invois: process.env.INVOIS_URL ?? "https://invois.sera.cx",
};

export interface AppTool<S extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  shape: S;
  run(args: z.infer<z.ZodObject<S>>): unknown;
}

const tool = <S extends z.ZodRawShape>(t: AppTool<S>) => t;

const reviewNote =
  "Give the user this link to review and confirm. Nothing is paid until they sign in the app.";

export const TOOLS = [
  tool({
    name: "list_sera_apps",
    title: "List Sera apps",
    description:
      "Apps in the Sera Explore tab, with what each does, its link, source code and setup tools.",
    shape: {},
    run: () => catalog.apps,
  }),
  tool({
    name: "gaji_create_payroll_plan",
    title: "Set up payroll in Gaji",
    description:
      "Build a monthly payroll plan for a small team: who is paid, how much, in which currency, on which day, and which stablecoin the employer pays from. Returns a link that opens Gaji on a review screen.",
    shape: {
      team: z.string().min(1).max(60).default("My team"),
      payday: z
        .number()
        .int()
        .min(1)
        .max(31)
        .describe("Day of the month; short months pay on their last day"),
      pay_with: z
        .string()
        .default("USDC")
        .describe("Stablecoin the employer pays from, e.g. USDC, USDT, MYRT"),
      people: z
        .array(
          z.object({
            name: z.string().min(1).max(60),
            address,
            currency,
            amount: amount.describe("Monthly pay in the person's currency"),
          }),
        )
        .min(1)
        .max(50),
    },
    run(a) {
      const plan: PayrollPlan = {
        kind: "payroll",
        v: 1,
        team: a.team,
        payday: a.payday,
        payWith: a.pay_with.toUpperCase(),
        people: a.people,
      };
      return {
        link: planLink(APP_URLS.gaji, plan),
        next_payday: nextPayday(a.payday).toISOString().slice(0, 10),
        people: a.people.length,
        note: `${reviewNote} Sera has no recurring payments yet, so on each payday the user opens Gaji and runs payroll (one signature per person).`,
      };
    },
  }),
  tool({
    name: "kongsi_create_split_bill",
    title: "Split a bill in Kongsi",
    description:
      "Split a bill between people, equally or by given shares. The user who paid gets everyone's share back in their chosen stablecoin. Returns a link to share with the group.",
    shape: {
      title: z.string().min(1).max(80),
      currency,
      pay_to: address.describe("Wallet of the person who paid the bill"),
      receive: z
        .string()
        .optional()
        .describe("Stablecoin to receive, e.g. MYRT. Defaults to the currency's main stablecoin"),
      total: amount
        .optional()
        .describe("Bill total; split equally between people when shares are not given"),
      people: z
        .array(z.object({ name: z.string().min(1).max(40), share: amount.optional() }))
        .min(2)
        .max(30)
        .describe("First person is the one who paid"),
    },
    run(a) {
      const shares = a.people.every((p) => p.share)
        ? a.people.map((p) => p.share as string)
        : a.total
          ? splitEqually(a.total, a.people.length)
          : null;
      if (!shares) throw new Error("Give either a total or a share for every person");
      const bill: SplitBill = {
        kind: "split",
        v: 1,
        title: a.title,
        currency: a.currency,
        payTo: a.pay_to,
        receive: (a.receive ?? defaultStable(a.currency)).toUpperCase(),
        people: a.people.map((p, i) => ({ name: p.name, share: shares[i] })),
      };
      return { link: planLink(APP_URLS.kongsi, bill), shares: bill.people, note: reviewNote };
    },
  }),
  tool({
    name: "pulang_prepare_send",
    title: "Prepare a send-home payment in Pulang",
    description:
      "Prepare money sent to someone's wallet in their currency (for example family in the Philippines). Saves the recipient in Pulang and pre-fills the amount.",
    shape: {
      name: z.string().min(1).max(60),
      address,
      currency,
      amount: amount.optional().describe("What the recipient should get, in their currency"),
      pay_with: z.string().optional().describe("Stablecoin to pay from, e.g. USDC"),
    },
    run(a) {
      const draft: SendHomeDraft = {
        kind: "send-home",
        v: 1,
        recipient: { name: a.name, address: a.address, currency: a.currency },
        amount: a.amount,
        payWith: a.pay_with?.toUpperCase(),
      };
      return { link: planLink(APP_URLS.pulang, draft), note: reviewNote };
    },
  }),
  tool({
    name: "invois_create_invoice",
    title: "Create an invoice in Invois",
    description:
      "Create an invoice the user can send to a client. The client can pay from any stablecoin and the user receives their own currency. Returns the payment link.",
    shape: {
      from: z.string().min(1).max(80).describe("The user's business or name"),
      to: z.string().min(1).max(80).describe("The client"),
      currency,
      pay_to: address.describe("The user's wallet"),
      items: z
        .array(
          z.object({
            description: z.string().min(1).max(120),
            quantity: z.number().positive().default(1),
            price: amount,
          }),
        )
        .min(1)
        .max(30),
      due: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
      note: z.string().max(200).optional(),
      number: z.string().max(40).optional(),
    },
    run(a) {
      const inv: Invoice = {
        kind: "invoice",
        v: 1,
        number: a.number ?? `INV-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`,
        from: a.from,
        to: a.to,
        currency: a.currency,
        receive: defaultStable(a.currency),
        payTo: a.pay_to,
        items: a.items,
        due: a.due,
        note: a.note,
      };
      return {
        link: planLink(APP_URLS.invois, inv),
        total: invoiceTotal(inv).toFixed(2),
        currency: a.currency,
        note: "Send this link to the client. It shows Paid once the money arrives.",
      };
    },
  }),
];

/** Mirrors PREFERRED in the kit without a network call; the app re-checks against Sera's live token list. */
function defaultStable(cur: string): string {
  const map: Record<string, string> = {
    USD: "USDC",
    MYR: "MYRT",
    SGD: "XSGD",
    IDR: "IDRT",
    PHP: "PHPC",
    INR: "TINR",
    THB: "THBT",
    VND: "VNDC",
    EUR: "EURC",
    JPY: "JPYC",
    GBP: "TGBP",
    AUD: "AUDD",
    HKD: "HKDR",
  };
  return map[cur] ?? "USDC";
}
