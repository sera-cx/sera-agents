/**
 * What the tools need from the outside world, as interfaces, so the server can
 * be tested with fakes and production can swap in Postgres and real clients.
 */
import type { Allowance, AllowanceLedger } from "sera-guardian";

export interface Account {
  userId: string;
  /** The user's Sera app wallet (Privy embedded wallet). */
  walletAddress: string;
  /** Privy wallet id, used by the executor to sign released tier 1 payments. */
  walletId: string;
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

/** What the executor needs to make a queued tier 1 payment. */
export interface QueuedPayment {
  id: string;
  userId: string;
  fromToken: string;
  amountRaw: string;
  toToken: string;
  recipient: string;
}

export interface AccountStore {
  account(userId: string): Promise<Account | undefined>;
  allowance(userId: string): Promise<Allowance | undefined>;
  contacts(userId: string): Promise<Contact[]>;
  savePending(a: PendingAction): Promise<void>;
  savePayment(p: QueuedPayment): Promise<void>;
  payment(id: string): Promise<QueuedPayment | undefined>;
  ledger: AllowanceLedger;
}

export interface SeraToken {
  symbol: string;
  address: string;
  decimals: number;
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

export interface Deps {
  store: AccountStore;
  sera: SeraReads;
  /** Value of `amountRaw` of `token` in the reference currency's minor units (MYR sen). */
  valueInRef(token: SeraToken, amountRaw: bigint, owner: string): Promise<bigint>;
  /** Strong-confirmation threshold and other Guardian limits. */
  strongConfirmAbove: bigint;
  /** Base URL of the Sera app's approval screen, e.g. https://app.sera.cx/approve */
  approveUrl: string;
  /** Base URL for pay links, e.g. https://pay.sera.cx */
  payUrl: string;
  now(): number;
  newId(): string;
  /** Screening hook; true means the address must not be paid. */
  isFlagged(address: string): Promise<boolean>;
}
