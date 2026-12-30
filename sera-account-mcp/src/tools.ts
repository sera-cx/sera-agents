/**
 * The tools the Sera assistant uses, for any MCP client.
 *
 * Tier 0 tools read. Every tool that could move money goes through the
 * Guardian: inside the user's allowance it is queued with a cancel window
 * (tier 1), otherwise it becomes a pending action the user approves in the Sera
 * app (tier 2 and 3). No tool here signs anything. Released tier 1 payments are
 * signed by the executor, under the user's Privy policy.
 *
 * `directory: true` marks the tools that may be listed in the Claude and
 * ChatGPT connector directories, whose rules forbid tools that transfer money.
 * In directory mode, money-moving tools are not registered at all and the
 * client hands off to the Sera app with a link.
 */
import { evaluate } from "sera-guardian";
import { z } from "zod";
import type { Principal } from "./auth.js";
import type { Account, Deps, PaymentRequests, SeraToken } from "./deps.js";
import { PaymentRequestError } from "./monetapay.js";

export class ToolError extends Error {}

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  directory: boolean;
  /** Moves no money and changes nothing in the user's account, so read access is enough. */
  readOnly: boolean;
  /** Saves something new, such as a link, so clients are not told it only reads. */
  creates?: boolean;
  shape: Record<string, z.ZodType>;
  run(p: Principal, args: any, deps: Deps): Promise<unknown>;
}

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "a 0x address");
const amount = z.string().regex(/^\d+(\.\d+)?$/, "a decimal amount like 25 or 25.50");
const symbol = z.string().min(2).max(12);

export function toRaw(human: string, decimals: number): bigint {
  const [whole, frac = ""] = human.split(".");
  if (frac.length > decimals) throw new ToolError(`at most ${decimals} decimal places`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

async function account(p: Principal, deps: Deps): Promise<Account> {
  const a = await deps.store.account(p.userId);
  if (!a)
    throw new ToolError("No Sera wallet for this sign-in. Open the Sera app once to create it.");
  return a;
}

async function token(sym: string, deps: Deps): Promise<SeraToken> {
  const t = (await deps.sera.tokens()).find((x) => x.symbol.toUpperCase() === sym.toUpperCase());
  if (!t) {
    const same = (await deps.sera.tokens())
      .filter((x) => x.currency?.toUpperCase() === sym.toUpperCase())
      .map((x) => x.symbol);
    throw new ToolError(
      `Sera does not support ${sym}${same.length ? `. For ${sym.toUpperCase()}, use one of: ${same.join(", ")}` : ""}`,
    );
  }
  return t;
}

/** Resolve "Mum" or 0x… to a saved contact or a raw address. */
async function payee(p: Principal, to: string, deps: Deps) {
  const contacts = await deps.store.contacts(p.userId);
  const byLabel = contacts.find((c) => c.label.toLowerCase() === to.toLowerCase());
  if (byLabel) return { address: byLabel.address, label: byLabel.label };
  if (/^0x[0-9a-fA-F]{40}$/.test(to)) {
    const saved = contacts.find((c) => c.address.toLowerCase() === to.toLowerCase());
    return { address: to, label: saved?.label };
  }
  throw new ToolError(`"${to}" is not a saved contact. Use a saved name or a 0x address.`);
}

async function pending(
  p: Principal,
  kind: string,
  tier: number,
  details: Record<string, unknown>,
  reasons: string[],
  deps: Deps,
) {
  const id = deps.newId();
  await deps.store.savePending({
    id,
    userId: p.userId,
    kind,
    tier,
    details,
    createdAt: deps.now(),
  });
  return {
    status: "needs_approval",
    tier,
    reasons,
    approve_url: `${deps.approveUrl}/${encodeURIComponent(id)}`,
    message: "Open the link in the Sera app to approve. Nothing moves until you do.",
  };
}

function paymentRequests(deps: Deps): PaymentRequests {
  if (!deps.requests) throw new ToolError("Payment links are not switched on yet.");
  return deps.requests;
}

/** Problems the user can fix are passed on; anything else stays in the log. */
async function friendly<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    if (e instanceof PaymentRequestError) throw new ToolError(e.message);
    process.stderr.write(
      `[sera-account-mcp] payment request failed: ${e instanceof Error ? e.message : e}\n`,
    );
    throw new ToolError("Payment links aren't working right now. Try again in a few minutes.");
  }
}

const notYet = (what: string) => async () => ({
  status: "not_available",
  message: `${what} is not available yet. It is on the Sera roadmap.`,
});

export const TOOLS: ToolDef[] = [
  {
    name: "get_balances",
    title: "Get balances",
    description: "Show the stablecoin balances in the signed-in user's Sera wallet.",
    directory: true,
    readOnly: true,
    shape: {},
    async run(p, _a, deps) {
      const acct = await account(p, deps);
      return { wallet: acct.walletAddress, balances: await deps.sera.balances(acct.walletAddress) };
    },
  },
  {
    name: "get_quote",
    title: "Get a quote",
    description:
      "Quote converting or sending one stablecoin as another, with Sera's live rate and fees. Moves nothing.",
    directory: true,
    readOnly: true,
    shape: { from: symbol, to: symbol, amount, recipient: address.optional() },
    async run(p, a: { from: string; to: string; amount: string; recipient?: string }, deps) {
      const acct = await account(p, deps);
      const [from, to] = await Promise.all([token(a.from, deps), token(a.to, deps)]);
      const q = await deps.sera.quote({
        from_token: from.address,
        to_token: to.address,
        from_amount: toRaw(a.amount, from.decimals).toString(),
        owner_address: acct.walletAddress,
        recipient: a.recipient ?? acct.walletAddress,
      });
      return { from: from.symbol, to: to.symbol, amount: a.amount, quote: q };
    },
  },
  {
    name: "track",
    title: "Track payments",
    description: "Show recent payments and conversions, or one by its id.",
    directory: true,
    readOnly: true,
    shape: { id: z.string().optional() },
    async run(p, a: { id?: string }, deps) {
      const acct = await account(p, deps);
      return deps.sera.orders(acct.walletAddress, a.id);
    },
  },
  {
    name: "pay_link",
    title: "Make a pay link",
    description:
      "Make a link that opens the Sera app with a payment filled in, for the user to review and approve. Moves nothing by itself.",
    directory: true,
    readOnly: true,
    shape: { to: address, amount, token: symbol, note: z.string().max(140).optional() },
    async run(_p, a: { to: string; amount: string; token: string; note?: string }, deps) {
      const u = new URL("/send", deps.payUrl);
      u.searchParams.set("to", a.to);
      u.searchParams.set("amount", a.amount);
      u.searchParams.set("token", a.token.toUpperCase());
      if (a.note) u.searchParams.set("note", a.note);
      return { url: u.toString() };
    },
  },
  {
    name: "request_payment",
    title: "Request a payment",
    description:
      "Make a link someone else can use to pay the signed-in user. It opens a checkout page and the money goes straight to the user's wallet. Payers need stablecoins; cards and bank transfers are not accepted. Use check_payment_requests to see if it has been paid.",
    directory: true,
    readOnly: true,
    creates: true,
    shape: {
      amount,
      token: symbol.describe("The coin the user wants to receive"),
      note: z.string().max(140).optional().describe("What it is for. The payer sees this"),
      name: z
        .string()
        .trim()
        .min(1)
        .max(40)
        .optional()
        .describe(
          "The user's own name, shown to the payer. Only if the user gave it; it stays for their later links",
        ),
    },
    async run(p, a: { amount: string; token: string; note?: string; name?: string }, deps) {
      const requests = paymentRequests(deps);
      const acct = await account(p, deps);
      const t = await token(a.token, deps);
      return friendly(requests.create(acct, { ...a, token: t.symbol }));
    },
  },
  {
    name: "check_payment_requests",
    title: "Check payment requests",
    description:
      "See whether links made with request_payment have been paid. Gives one by its id, or the user's 20 newest.",
    directory: true,
    readOnly: true,
    shape: { id: z.string().max(64).optional() },
    async run(p, a: { id?: string }, deps) {
      const requests = paymentRequests(deps);
      if (!a.id) return { requests: await friendly(requests.list(p.userId)) };
      const r = await friendly(requests.get(p.userId, a.id));
      if (!r) throw new ToolError("No payment request with that id.");
      return { requests: [r] };
    },
  },
  {
    name: "manage_contacts",
    title: "Manage contacts",
    description:
      "List saved contacts. Adding or removing one changes who Sera may pay, so it goes to the Sera app for approval.",
    directory: false,
    readOnly: false,
    shape: {
      action: z.enum(["list", "add", "remove"]),
      label: z.string().max(40).optional(),
      address: address.optional(),
    },
    async run(p, a: { action: "list" | "add" | "remove"; label?: string; address?: string }, deps) {
      if (a.action === "list") return { contacts: await deps.store.contacts(p.userId) };
      if (!a.label && !a.address) throw new ToolError("give a label or an address");
      const d = evaluate(
        { kind: "admin", change: "recipients" },
        {
          limits: { strongConfirmAbove: deps.strongConfirmAbove },
          now: deps.now(),
        },
      );
      return pending(
        p,
        `contact_${a.action}`,
        d.tier,
        { label: a.label, address: a.address },
        d.reasons,
        deps,
      );
    },
  },
  {
    name: "send",
    title: "Send money",
    description:
      "Pay a saved contact or address in any supported stablecoin. Inside the user's allowance it goes after a 10-minute cancel window; otherwise the user approves it in the Sera app.",
    directory: false,
    readOnly: false,
    shape: { to: z.string().min(1), amount, token: symbol, receive_as: symbol.optional() },
    async run(p, a: { to: string; amount: string; token: string; receive_as?: string }, deps) {
      const acct = await account(p, deps);
      const t = await token(a.token, deps);
      const raw = toRaw(a.amount, t.decimals);
      if (raw <= 0n) throw new ToolError("amount must be more than zero");
      const who = await payee(p, a.to, deps);
      const [allowance, value] = await Promise.all([
        deps.store.allowance(p.userId),
        deps.valueInRef(t, raw, acct.walletAddress),
      ]);
      const receive = a.receive_as ? await token(a.receive_as, deps) : t;
      const details = {
        to: who.address,
        label: who.label,
        amount: a.amount,
        token: t.symbol,
        receive_as: receive.symbol,
        value_ref: value.toString(),
      };
      const now = deps.now();
      // Sanctions, KYT and KYA screening run at Sera on every transaction, so they are not repeated here.
      const queued = await deps.store.withPaymentLock(p.userId, async (ledger) => {
        const committed = allowance ? await ledger.committedThisMonth(allowance, now) : 0n;
        const d = evaluate(
          {
            kind: "payment",
            wallet: acct.walletAddress,
            token: t.address,
            recipient: who.address,
            amount: value,
          },
          { allowance, committed, limits: { strongConfirmAbove: deps.strongConfirmAbove }, now },
        );
        if (d.action !== "auto" || !allowance || !d.cancellableUntil) return { d, id: undefined };
        const id = deps.newId();
        await ledger.queue({
          id,
          userId: p.userId,
          allowanceId: allowance.id,
          amountRef: value,
          fromToken: t.address,
          toToken: receive.address,
          amountRaw: raw.toString(),
          recipient: who.address,
          createdAt: now,
          releaseAt: d.cancellableUntil,
        });
        return { d, id };
      });
      const d = queued.d;
      if (d.action === "deny") throw new ToolError(`Sera won't send this: ${d.reasons.join("; ")}`);
      if (queued.id && d.cancellableUntil) {
        return {
          status: "queued",
          tier: 1,
          payment_id: queued.id,
          cancellable_until: new Date(d.cancellableUntil).toISOString(),
          ...details,
        };
      }
      return pending(p, "send", d.tier, details, d.reasons, deps);
    },
  },
  {
    name: "cancel_payment",
    title: "Cancel a queued payment",
    description: "Cancel a payment that is still inside its 10-minute cancel window.",
    directory: false,
    readOnly: false,
    shape: { payment_id: z.string().min(1) },
    async run(p, a: { payment_id: string }, deps) {
      const ok = await deps.store.ledger.cancel(a.payment_id, p.userId, deps.now());
      return {
        cancelled: ok,
        ...(ok
          ? {}
          : { message: "Not cancelled: it has already gone, was not queued, or is not yours." }),
      };
    },
  },
  {
    name: "schedule",
    title: "Schedule a recurring payment",
    description:
      "Set up a repeating payment, such as monthly to Mum. Always needs approval in the Sera app.",
    directory: false,
    readOnly: false,
    shape: {
      to: z.string().min(1),
      amount,
      token: symbol,
      every: z.enum(["week", "month"]),
      start: z.string().optional(),
    },
    async run(p, a: Record<string, string>, deps) {
      const t = await token(a.token, deps);
      const d = evaluate(
        { kind: "admin", change: "allowance" },
        {
          limits: { strongConfirmAbove: deps.strongConfirmAbove },
          now: deps.now(),
        },
      );
      return pending(p, "schedule", d.tier, { ...a, token: t.symbol }, d.reasons, deps);
    },
  },
  {
    name: "set_rate",
    title: "Convert at a target rate",
    description:
      "Ask Sera to convert when a rate is reached. Needs approval in the Sera app, because Sera places a signed order.",
    directory: false,
    readOnly: false,
    shape: {
      from: symbol.describe("The coin being changed"),
      to: symbol.describe("The coin wanted"),
      amount: amount.describe("How much of `from` to change"),
      rate: amount.describe("The target rate as the user said it, such as 4.80"),
      per: symbol.describe(
        "Which of the two coins the rate is for one of. For 4.80 ringgit to the dollar, the dollar coin.",
      ),
    },
    async run(p, a: Record<string, string>, deps) {
      const [from, to, per] = await Promise.all([
        token(a.from, deps),
        token(a.to, deps),
        token(a.per, deps),
      ]);
      if (from.symbol === to.symbol) throw new ToolError("from and to must be different coins");
      if (per.symbol !== from.symbol && per.symbol !== to.symbol)
        throw new ToolError(`per must be ${from.symbol} or ${to.symbol}`);
      return pending(
        p,
        "set_rate",
        2,
        { ...a, from: from.symbol, to: to.symbol, per: per.symbol },
        ["placing an order needs the user's signature"],
        deps,
      );
    },
  },
  {
    name: "cancel_rate",
    title: "Cancel a target-rate order",
    description: "Cancel an order made with set_rate. Needs approval in the Sera app.",
    directory: false,
    readOnly: false,
    shape: { order_id: z.string().min(1) },
    async run(p, a: Record<string, string>, deps) {
      return pending(
        p,
        "cancel_rate",
        2,
        a,
        ["cancelling an order needs the user's signature"],
        deps,
      );
    },
  },
  {
    name: "withdraw_vault",
    title: "Withdraw from Sera",
    description:
      "Move funds from the user's Sera vault back to their wallet. Needs approval in the Sera app.",
    directory: false,
    readOnly: false,
    shape: { token: symbol, amount },
    async run(p, a: Record<string, string>, deps) {
      return pending(p, "withdraw_vault", 2, a, ["withdrawals need the user's signature"], deps);
    },
  },
  {
    name: "book",
    title: "Book and pay",
    description: "Book travel or services and pay in stablecoins. Not available yet.",
    directory: false,
    readOnly: true,
    shape: { what: z.string().max(200) },
    run: notYet("Booking"),
  },
  {
    name: "cash_out",
    title: "Cash out to a bank",
    description:
      "Cash out stablecoins to a bank account through a licensed partner. Not available yet.",
    directory: false,
    readOnly: true,
    shape: { amount, token: symbol },
    run: notYet("Cash out"),
  },
];

export function toolsFor(mode: "full" | "directory"): ToolDef[] {
  return mode === "directory" ? TOOLS.filter((t) => t.directory) : TOOLS;
}
