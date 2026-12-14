/** In-memory AccountStore for development and tests. Production uses Postgres with the same rules. */
import { type Allowance, AllowanceLedger } from "sera-guardian";
import type { Account, AccountStore, Contact, PendingAction, QueuedPayment } from "./deps.js";

export class MemoryStore implements AccountStore {
  readonly ledger = new AllowanceLedger();
  readonly accounts = new Map<string, Account>();
  readonly allowances = new Map<string, Allowance>();
  readonly contactLists = new Map<string, Contact[]>();
  readonly pendingActions: PendingAction[] = [];
  readonly payments = new Map<string, QueuedPayment>();

  async account(userId: string) {
    return this.accounts.get(userId);
  }
  async allowance(userId: string) {
    return this.allowances.get(userId);
  }
  async contacts(userId: string) {
    return this.contactLists.get(userId) ?? [];
  }
  async savePending(a: PendingAction) {
    this.pendingActions.push(a);
  }
  async savePayment(p: QueuedPayment) {
    if (this.payments.has(p.id)) throw new Error(`payment ${p.id} exists`);
    this.payments.set(p.id, p);
  }
  async payment(id: string) {
    return this.payments.get(id);
  }
}
