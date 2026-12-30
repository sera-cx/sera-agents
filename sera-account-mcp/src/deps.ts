/**
 * What the tools need from the outside world, as interfaces, so the server can
 * be tested against PGlite and fakes, and run against Postgres in production.
 */
import type { Allowance } from "sera-guardian";

export interface Account {
  userId: string;
  /** The user's Sera app wallet (Privy embedded wallet). */
  walletAddress: string;
  /**
   * Privy wallet id of the embedded wallet, used by the executor to sign
   * released tier 1 payments. Absent for users who signed in with an external
   * wallet (MetaMask, Coinbase): they can read and approve in the app, but
   * cannot have an allowance, because Sera's signer cannot sign for them.
   */
  walletId?: string;
}

export interface Contact {
  id: string;
  label: string;
  address: string;
  addedAt: number;
}

/** A payment or change waiting for the user to approve it in the Sera app. */
export interface PendingAction {
  id: string;
  userId: string;
  kind: string;
  tier: number;
  details: Record<string, unknown>;
  createdAt: number;
}

export type PendingStatus = "pending" | "approved" | "declined";

/** A pending action as the Sera app's Approve screen sees it. */
export interface PendingRecord extends PendingAction {
  status: PendingStatus;
  decidedAt?: number;
  result?: Record<string, unknown>;
}

/** A tier 1 payment with its current status, for the app's "Going out soon" list. */
export interface PaymentRecord extends Payment {
  status: PaymentStatus;
  result?: string;
}

/** A tier 1 payment, from queueing to release. */
export interface Payment {
  id: string;
  userId: string;
  allowanceId: string;
  /** Value in reference minor units (MYR sen), counted against the budget. */
  amountRef: bigint;
  fromToken: string;
  toToken: string;
  amountRaw: string;
  recipient: string;
  createdAt: number;
  releaseAt: number;
}

export type PaymentStatus = "queued" | "sending" | "released" | "cancelled" | "failed";

export interface PaymentLedger {
  /** Queued, sending and released payments this calendar month. */
  committedThisMonth(allowance: Allowance, now: number): Promise<bigint>;
  /** Throws if the id exists, so a retry cannot pay twice. */
  queue(p: Payment): Promise<void>;
  /** The user's own payment, still in its window. */
  cancel(id: string, userId: string, now: number): Promise<boolean>;
  due(now: number, limit?: number): Promise<Payment[]>;
  /** Atomically move queued → sending. False if another worker got it, or it was cancelled. */
  claim(id: string): Promise<boolean>;
  markReleased(id: string, ref: string): Promise<void>;
  markFailed(id: string, error: string): Promise<void>;
  status(id: string): Promise<PaymentStatus | undefined>;
}

export interface AccountStore {
  account(userId: string): Promise<Account | undefined>;
  upsertAccount(a: Account): Promise<void>;
  allowance(userId: string): Promise<Allowance | undefined>;
  contacts(userId: string): Promise<Contact[]>;
  savePending(a: PendingAction): Promise<void>;
  /** The user's actions, newest first. Only status "pending" unless `all`. */
  listPending(userId: string, opts?: { all?: boolean; limit?: number }): Promise<PendingRecord[]>;
  /** One of the user's actions. Undefined if it does not exist or belongs to someone else. */
  getPending(id: string, userId: string): Promise<PendingRecord | undefined>;
  /**
   * Close a pending action once. Approving a contact change also saves or
   * removes the contact, in the same transaction.
   * "missing" = not this user's; "closed" = already decided.
   */
  decidePending(
    id: string,
    userId: string,
    approve: boolean,
    result: Record<string, unknown> | undefined,
    now: number,
  ): Promise<PendingRecord | "missing" | "closed">;
  /** The user's tier 1 payments, newest first. */
  listPayments(
    userId: string,
    opts?: { status?: PaymentStatus; limit?: number },
  ): Promise<PaymentRecord[]>;
  ledger: PaymentLedger;
  /**
   * Run `fn` with the user's allowance locked, so two concurrent payments
   * cannot both pass the monthly budget check.
   */
  withPaymentLock<T>(userId: string, fn: (ledger: PaymentLedger) => Promise<T>): Promise<T>;
}

export interface SeraToken {
  symbol: string;
  address: string;
  decimals: number;
  /** ISO code of the currency the token tracks, e.g. MYR for MYRT. */
  currency?: string;
}

export interface SeraReads {
  tokens(): Promise<SeraToken[]>;
  balances(owner: string): Promise<unknown>;
  quote(req: {
    from_token: string;
    to_token: string;
    from_amount: string;
    owner_address: string;
    recipient: string;
  }): Promise<{
    uuid: string;
    route_params: { minOutputAmount: string; maxInputAmount: string };
    [k: string]: unknown;
  }>;
  orders(owner: string, tradeId?: string): Promise<unknown>;
}

/** A link someone else can pay the user with, and whether they have. */
export interface PaymentRequest {
  id: string;
  url: string;
  /** pending, paid, expired, cancelled, refunded or partially_refunded */
  status: string;
  amount: string;
  token: string;
  note?: string;
  /** Set on the test network, where the coins are worth nothing. */
  test_money?: true;
  created_at: string;
  expires_at?: string;
  paid_at?: string;
}

export interface PaymentRequests {
  create(
    account: Account,
    r: { amount: string; token: string; note?: string; name?: string },
  ): Promise<PaymentRequest>;
  /** Undefined if it does not exist or belongs to someone else. */
  get(userId: string, id: string): Promise<PaymentRequest | undefined>;
  /** The user's requests, newest first. */
  list(userId: string): Promise<PaymentRequest[]>;
}

export interface Deps {
  store: AccountStore;
  sera: SeraReads;
  /** Value of `amountRaw` of `token` in the reference currency's minor units (MYR sen). */
  valueInRef(token: SeraToken, amountRaw: bigint, owner: string): Promise<bigint>;
  /** Strong-confirmation threshold, reference minor units. */
  strongConfirmAbove: bigint;
  /** Base URL of the Sera app's approval screen, e.g. https://app.sera.cx/approve */
  approveUrl: string;
  /** Makes "pay me" links. Absent until MONETAPAY_KEY is set. */
  requests?: PaymentRequests;
  /** Base URL for pay_link, e.g. https://pay.sera.cx */
  payUrl: string;
  now(): number;
  newId(): string;
}
