// Setup tools for the starter apps. The Sera assistant calls these to turn a
// request like "pay my 3 staff on the 25th" into a plan, and hands the user
// the link. The app opens on a review screen; nothing is paid until the user
// signs there. No tool here can move money, read balances or hold keys.
import {
  type BulkPay,
  type DonationPage,
  type FeeBill,
  type GiftRun,
  type Invoice,
  invoiceTotal,
  type KutuGroup,
  nextPayday,
  type PaymentRequest,
  type PayrollPlan,
  planLink,
  type SavingsGoal,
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

/** Where each app is served. Override per app for a fork on its own domain. */
export const APP_URLS = {
  gaji: process.env.GAJI_URL ?? "https://agents.sera.cx/store/payroll/",
  kongsi: process.env.KONGSI_URL ?? "https://agents.sera.cx/store/split-bills/",
  pulang: process.env.PULANG_URL ?? "https://agents.sera.cx/store/send-home/",
  invoice: process.env.INVOICE_URL ?? "https://agents.sera.cx/store/invoices/",
  minta: process.env.MINTA_URL ?? "https://agents.sera.cx/store/request-money/",
  pukal: process.env.PUKAL_URL ?? "https://agents.sera.cx/store/bulk-pay/",
  duitraya: process.env.DUITRAYA_URL ?? "https://agents.sera.cx/store/gift-money/",
  kutu: process.env.KUTU_URL ?? "https://agents.sera.cx/store/kutu/",
  tabung: process.env.TABUNG_URL ?? "https://agents.sera.cx/store/savings/",
  kembara: process.env.KEMBARA_URL ?? "https://agents.sera.cx/store/travel/",
  derma: process.env.DERMA_URL ?? "https://agents.sera.cx/store/donate/",
  yuran: process.env.YURAN_URL ?? "https://agents.sera.cx/store/fees/",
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
      "Apps in the Sera Explore tab, with what each does, its link, source code and setup tools. Each app has a Malaysia edition (Malay names) and a Singapore edition (Chinese names, e.g. 红包 Hóngbāo is the gift money app); pass region to get that edition's names and links.",
    shape: {
      region: z
        .enum(["my", "sg"])
        .default("my")
        .describe("my = Malaysia edition, sg = Singapore edition"),
    },
    run: (a) =>
      catalog.apps.map(({ regions, ...app }) => {
        const r = a.region === "sg" ? regions?.sg : undefined;
        return r ? { ...app, ...r, name_ms: app.name } : app;
      }),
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
    name: "invoice_create",
    title: "Create an invoice in Invoice",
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
        link: planLink(APP_URLS.invoice, inv),
        total: invoiceTotal(inv).toFixed(2),
        currency: a.currency,
        note: "Send this link to the client. It shows Paid once the money arrives.",
      };
    },
  }),
  tool({
    name: "minta_create_request",
    title: "Request money with Minta",
    description:
      "Make a 'pay me' link and QR for the user. Payers can pay from any stablecoin; the user receives their currency. Leave amount empty for an open amount.",
    shape: {
      name: z.string().min(1).max(60).describe("The user's name as payers will see it"),
      pay_to: address.describe("The user's wallet"),
      currency,
      amount: amount.optional(),
      note: z.string().max(120).optional(),
    },
    run(a) {
      const req: PaymentRequest = {
        kind: "request",
        v: 1,
        name: a.name,
        payTo: a.pay_to,
        currency: a.currency,
        receive: defaultStable(a.currency),
        amount: a.amount,
        note: a.note,
      };
      return {
        link: planLink(APP_URLS.minta, req),
        note: "Share this link or open it to show the QR.",
      };
    },
  }),
  tool({
    name: "bayar_pukal_prepare",
    title: "Prepare a bulk payment run in Bayar Pukal",
    description:
      "Prepare a run that pays many suppliers, freelancers or sellers, each in their own currency, from one stablecoin. Returns a link to a review screen.",
    shape: {
      title: z.string().min(1).max(80).default("Supplier payments"),
      pay_with: z.string().default("USDT"),
      rows: z
        .array(
          z.object({
            name: z.string().min(1).max(80),
            address,
            currency,
            amount,
            reference: z.string().max(40).optional(),
          }),
        )
        .min(1)
        .max(100),
    },
    run(a) {
      const run: BulkPay = {
        kind: "bulk",
        v: 1,
        title: a.title,
        payWith: a.pay_with.toUpperCase(),
        rows: a.rows,
      };
      return { link: planLink(APP_URLS.pukal, run), payments: a.rows.length, note: reviewNote };
    },
  }),
  tool({
    name: "duit_raya_prepare",
    title: "Prepare festive gift money in Duit Raya",
    description:
      "Prepare gift money (duit raya, ang pao, Deepavali) for a list of people, each in their own currency, with a greeting. Returns a link to review and send.",
    shape: {
      occasion: z.enum([
        "Hari Raya",
        "Chinese New Year",
        "Deepavali",
        "Christmas",
        "Birthday",
        "Wedding",
      ]),
      from: z.string().min(1).max(60),
      message: z.string().max(160).optional(),
      pay_with: z.string().default("USDT"),
      people: z
        .array(z.object({ name: z.string().min(1).max(60), address, currency, amount }))
        .min(1)
        .max(50),
    },
    run(a) {
      const greet: Record<string, string> = {
        "Hari Raya": "Selamat Hari Raya, maaf zahir dan batin",
        "Chinese New Year": "Gong xi fa cai, wishing you a prosperous year",
        Deepavali: "Happy Deepavali, may light fill your home",
        Christmas: "Merry Christmas and a happy new year",
        Birthday: "Happy birthday",
        Wedding: "Congratulations on your wedding",
      };
      const run: GiftRun = {
        kind: "gift",
        v: 1,
        occasion: a.occasion,
        from: a.from,
        message: a.message ?? greet[a.occasion],
        payWith: a.pay_with.toUpperCase(),
        people: a.people,
      };
      return { link: planLink(APP_URLS.duitraya, run), note: reviewNote };
    },
  }),
  tool({
    name: "kutu_create_group",
    title: "Start a kutu (rotating savings) group",
    description:
      "Set up a rotating savings group: everyone pays the same amount each month and one member collects the pot, in the order given. Returns the group link to share.",
    shape: {
      name: z.string().min(1).max(60),
      currency,
      amount: amount.describe("Each member's monthly contribution"),
      day: z.number().int().min(1).max(28).describe("Day of month payments are due"),
      start: z
        .string()
        .regex(/^\d{4}-\d{2}$/)
        .describe("First month, YYYY-MM"),
      members: z
        .array(z.object({ name: z.string().min(1).max(60), address }))
        .min(2)
        .max(24),
    },
    run(a) {
      const g: KutuGroup = {
        kind: "kutu",
        v: 1,
        name: a.name,
        currency: a.currency,
        receive: defaultStable(a.currency),
        amount: a.amount,
        day: a.day,
        start: a.start,
        members: a.members,
      };
      return {
        link: planLink(APP_URLS.kutu, g),
        pot_per_round: (Number(a.amount) * (a.members.length - 1)).toFixed(2),
        note: "Share the link with the group. Each member pays that round's collector directly.",
      };
    },
  }),
  tool({
    name: "tabung_create_goal",
    title: "Create a savings goal in Tabung",
    description:
      "Create a savings goal in the currency the user will spend in, e.g. RM1,500 for Raya by March. Money stays in the user's wallet.",
    shape: {
      name: z.string().min(1).max(60),
      currency,
      target: amount,
      by: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
    },
    run(a) {
      const g: SavingsGoal = {
        kind: "goal",
        v: 1,
        name: a.name,
        currency: a.currency,
        target: a.target,
        by: a.by,
      };
      return {
        link: planLink(APP_URLS.tabung, g),
        note: "Opening the link adds the goal in Tabung.",
      };
    },
  }),
  tool({
    name: "derma_create_page",
    title: "Create a donation page in Derma",
    description:
      "Create a donation or tip page that accepts any stablecoin and pays the cause in one currency. Returns the page link.",
    shape: {
      name: z.string().min(1).max(80),
      about: z.string().max(500).default(""),
      pay_to: address,
      currency,
      presets: z.array(amount).min(1).max(6).default(["10", "30", "50", "100"]),
      goal: amount.optional(),
    },
    run(a) {
      const p: DonationPage = {
        kind: "donate",
        v: 1,
        name: a.name,
        about: a.about,
        payTo: a.pay_to,
        currency: a.currency,
        receive: defaultStable(a.currency),
        presets: a.presets,
        goal: a.goal,
      };
      return { link: planLink(APP_URLS.derma, p) };
    },
  }),
  tool({
    name: "yuran_create_fee_link",
    title: "Create a fee payment link in Yuran",
    description:
      "For a school or tuition centre: create a link a parent can pay from any stablecoin, with the fee reference and a printable receipt.",
    shape: {
      institution: z.string().min(1).max(80),
      pay_to: address,
      currency,
      amount,
      reference: z.string().min(1).max(40),
      student: z.string().max(80).optional(),
      description: z.string().max(120).optional(),
      due: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
    },
    run(a) {
      const f: FeeBill = {
        kind: "fee",
        v: 1,
        institution: a.institution,
        payTo: a.pay_to,
        currency: a.currency,
        receive: defaultStable(a.currency),
        amount: a.amount,
        reference: a.reference,
        student: a.student,
        description: a.description,
        due: a.due,
      };
      return { link: planLink(APP_URLS.yuran, f) };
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
