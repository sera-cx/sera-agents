/**
 * The Guardian decides, for every action the Sera assistant wants to take,
 * whether it can go ahead on its own, needs the user's tap, needs strong
 * confirmation, or is refused.
 *
 * Tiers
 *   0  Read only (balances, quotes, rates, tracking). Always allowed.
 *   1  Inside a pre-authorised allowance. Runs without a tap, after a cancel
 *      window in which the user can stop it.
 *   2  A payment outside the allowance. Needs the user's tap (passkey).
 *   3  Large payments and any change to who or what the agent may pay
 *      (allowance, recipients, signers, policy). Needs strong confirmation.
 *
 * The engine is pure: no I/O, no clock. Callers pass `now` (ms) and amounts in
 * a reference currency's minor units (MYR sen by default) as bigint, already
 * converted with a fresh Sera quote.
 */

export type Tier = 0 | 1 | 2 | 3;
export type Action = "auto" | "confirm" | "strong_confirm" | "deny";

export interface SavedRecipient {
  address: string;
  label: string;
  /** When the recipient was saved (ms). New recipients wait out the cool-off. */
  addedAt: number;
}

export interface Allowance {
  id: string;
  /** The wallet the allowance spends from. */
  wallet: string;
  /** Monthly budget, reference minor units. */
  monthlyBudget: bigint;
  /** Largest single payment the agent may make alone, reference minor units. */
  perPaymentCap: bigint;
  /** Token addresses the agent may spend. */
  tokens: string[];
  recipients: SavedRecipient[];
  /** Expiry (ms). Allowances are capped at 90 days. */
  expiresAt: number;
  createdAt: number;
  /** Default 10 minutes. */
  cancelWindowMs?: number;
  /** Default 24 hours. */
  recipientCoolOffMs?: number;
  /** Calendar month boundary offset from UTC in minutes. Default +480 (Malaysia). */
  tzOffsetMinutes?: number;
  revoked?: boolean;
}

export interface GuardianLimits {
  /** At or above this, a payment is tier 3 even with a tap. Reference minor units. */
  strongConfirmAbove: bigint;
  /** Longest allowance a user may grant. Default 90 days. */
  maxAllowanceMs?: number;
  /** Largest monthly budget on the main wallet before a separate spending wallet is required. */
  maxMainWalletMonthlyBudget?: bigint;
}

export type Request =
  | { kind: "read" }
  | {
      kind: "payment";
      wallet: string;
      token: string;
      recipient: string;
      /** Value in reference minor units. */
      amount: bigint;
      /** Set by sanctions screening. A flagged recipient is always refused. */
      recipientFlagged?: boolean;
    }
  | { kind: "admin"; change: "allowance" | "recipients" | "signer" | "policy" };

export interface Decision {
  tier: Tier;
  action: Action;
  reasons: string[];
  /** For tier 1: the time (ms) until which the user can cancel. */
  cancellableUntil?: number;
}

export const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_CANCEL_WINDOW_MS = 10 * 60 * 1000;
export const DEFAULT_COOL_OFF_MS = DAY_MS;
export const DEFAULT_MAX_ALLOWANCE_MS = 90 * DAY_MS;
export const DEFAULT_TZ_OFFSET_MIN = 8 * 60;

const eqAddr = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Checks an allowance the user is about to grant. Returns problems, empty when valid. */
export function validateAllowance(a: Allowance, limits: GuardianLimits): string[] {
  const problems: string[] = [];
  const maxMs = limits.maxAllowanceMs ?? DEFAULT_MAX_ALLOWANCE_MS;
  if (a.expiresAt <= a.createdAt) problems.push("expiry must be after creation");
  if (a.expiresAt - a.createdAt > maxMs)
    problems.push(`allowance may last at most ${Math.round(maxMs / DAY_MS)} days`);
  if (a.perPaymentCap <= 0n) problems.push("per-payment cap must be positive");
  if (a.monthlyBudget <= 0n) problems.push("monthly budget must be positive");
  if (a.perPaymentCap > a.monthlyBudget)
    problems.push("per-payment cap cannot exceed the monthly budget");
  if (a.perPaymentCap >= limits.strongConfirmAbove) {
    problems.push("per-payment cap must be below the strong-confirmation threshold");
  }
  if (
    limits.maxMainWalletMonthlyBudget !== undefined &&
    a.monthlyBudget > limits.maxMainWalletMonthlyBudget
  ) {
    problems.push("budget above the main-wallet limit: use a separate spending wallet");
  }
  if (a.tokens.length === 0) problems.push("at least one token is required");
  if (a.recipients.length === 0) problems.push("at least one saved recipient is required");
  return problems;
}

/** Start (ms, UTC) of the calendar month containing `now`, in the allowance's time zone. */
export function monthStart(now: number, tzOffsetMinutes = DEFAULT_TZ_OFFSET_MIN): number {
  const shift = tzOffsetMinutes * 60 * 1000;
  const local = new Date(now + shift);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - shift;
}

// ---- Ledger -----------------------------------------------------------------

export type EntryStatus = "queued" | "sending" | "released" | "cancelled" | "failed";

export interface LedgerEntry {
  id: string;
  allowanceId: string;
  amount: bigint;
  recipient: string;
  token: string;
  createdAt: number;
  /** The entry is sent to the signer at or after this time, unless cancelled. */
  releaseAt: number;
  status: EntryStatus;
}

/**
 * In-memory ledger of allowance spending. Production stores the same rows in a
 * database with a unique id per payment; the rules here are the contract.
 */
export class AllowanceLedger {
  private entries = new Map<string, LedgerEntry>();

  /** Spent or committed this month: queued, sending and released entries count; cancelled and failed do not. */
  committedThisMonth(allowance: Allowance, now: number): bigint {
    const from = monthStart(now, allowance.tzOffsetMinutes);
    let sum = 0n;
    for (const e of this.entries.values()) {
      if (e.allowanceId !== allowance.id) continue;
      if (e.status === "cancelled" || e.status === "failed") continue;
      if (e.createdAt < from) continue;
      sum += e.amount;
    }
    return sum;
  }

  /** Queue a tier 1 payment. Throws if the id is reused, so a retry cannot pay twice. */
  queue(e: Omit<LedgerEntry, "status">): LedgerEntry {
    if (this.entries.has(e.id)) throw new Error(`payment ${e.id} already recorded`);
    const entry: LedgerEntry = { ...e, status: "queued" };
    this.entries.set(e.id, entry);
    return entry;
  }

  /** The user cancels inside the window. Returns false when it is too late or not queued. */
  cancel(id: string, now: number): boolean {
    const e = this.entries.get(id);
    if (!e || e.status !== "queued" || now >= e.releaseAt) return false;
    e.status = "cancelled";
    return true;
  }

  /** Queued payments whose cancel window has passed, oldest first. */
  due(now: number): LedgerEntry[] {
    return [...this.entries.values()]
      .filter((e) => e.status === "queued" && now >= e.releaseAt)
      .sort((a, b) => a.releaseAt - b.releaseAt);
  }

  /** Claim a due payment before signing it, so no other worker sends it too. */
  markSending(id: string) {
    this.setStatus(id, ["queued"], "sending");
  }

  markReleased(id: string) {
    this.setStatus(id, ["queued", "sending"], "released");
  }

  /** A payment the signer or Sera refused. It no longer counts against the budget. */
  markFailed(id: string) {
    this.setStatus(id, ["queued", "sending"], "failed");
  }

  get(id: string): LedgerEntry | undefined {
    const e = this.entries.get(id);
    return e ? { ...e } : undefined;
  }

  private setStatus(id: string, from: EntryStatus[], to: EntryStatus) {
    const e = this.entries.get(id);
    if (!e) throw new Error(`unknown payment ${id}`);
    if (!from.includes(e.status))
      throw new Error(`payment ${id} is ${e.status}, not ${from.join(" or ")}`);
    e.status = to;
  }
}

// ---- Decision -----------------------------------------------------------------

export interface EvaluateContext {
  allowance?: Allowance;
  /**
   * Committed spend this month for the allowance. Pass this when the ledger
   * lives in a database; otherwise pass `ledger` and it is computed.
   */
  committed?: bigint;
  ledger?: AllowanceLedger;
  limits: GuardianLimits;
  now: number;
}

export function evaluate(req: Request, ctx: EvaluateContext): Decision {
  if (req.kind === "read") return { tier: 0, action: "auto", reasons: ["read only"] };

  if (req.kind === "admin") {
    return {
      tier: 3,
      action: "strong_confirm",
      reasons: [
        `changing ${req.change} changes what the agent may pay, so it needs strong confirmation`,
      ],
    };
  }

  if (req.recipientFlagged)
    return { tier: 3, action: "deny", reasons: ["recipient failed sanctions screening"] };
  if (req.amount <= 0n) return { tier: 2, action: "deny", reasons: ["amount must be positive"] };

  if (req.amount >= ctx.limits.strongConfirmAbove) {
    return {
      tier: 3,
      action: "strong_confirm",
      reasons: ["amount is at or above the strong-confirmation threshold"],
    };
  }

  const reasons = allowanceMisses(req, ctx);
  if (reasons.length > 0) return { tier: 2, action: "confirm", reasons };

  const a = ctx.allowance as Allowance;
  return {
    tier: 1,
    action: "auto",
    reasons: ["inside the allowance"],
    cancellableUntil: ctx.now + (a.cancelWindowMs ?? DEFAULT_CANCEL_WINDOW_MS),
  };
}

/** Why a payment is outside the allowance. Empty means it fits. */
function allowanceMisses(
  req: Extract<Request, { kind: "payment" }>,
  ctx: EvaluateContext,
): string[] {
  const a = ctx.allowance;
  if (!a) return ["no allowance"];
  const out: string[] = [];
  if (a.revoked) out.push("allowance revoked");
  if (ctx.now >= a.expiresAt) out.push("allowance expired");
  if (!eqAddr(a.wallet, req.wallet)) out.push("payment is from a different wallet");
  if (!a.tokens.some((t) => eqAddr(t, req.token))) out.push("token not in the allowance");

  const saved = a.recipients.find((r) => eqAddr(r.address, req.recipient));
  if (!saved) out.push("this person is not on your automatic payments list");
  else if (ctx.now < saved.addedAt + (a.recipientCoolOffMs ?? DEFAULT_COOL_OFF_MS)) {
    out.push("recipient was saved less than 24 hours ago");
  }

  if (req.amount > a.perPaymentCap) out.push("amount is above the per-payment cap");
  const committed = ctx.committed ?? ctx.ledger?.committedThisMonth(a, ctx.now);
  // Never assume nothing was spent: that would let the budget be skipped.
  if (committed === undefined)
    throw new Error("evaluate needs `committed` or `ledger` for a payment");
  if (committed + req.amount > a.monthlyBudget) out.push("would exceed this month's budget");
  return out;
}
