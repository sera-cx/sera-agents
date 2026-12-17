/** The Sera app API on mcp.sera.cx (/app/*), called with the user's Privy token. */
import { ACCOUNT_API_URL } from "./config";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface Account {
  user_id: string;
  wallet_address: string;
  embedded_wallet: boolean;
}

export interface Pending {
  id: string;
  kind: string;
  tier: number;
  details: Record<string, unknown>;
  status: "pending" | "approved" | "declined";
  created_at: string;
  decided_at?: string;
  result?: Record<string, unknown>;
}

export interface QueuedPayment {
  id: string;
  to: string;
  label?: string;
  amount: string;
  token: string;
  receive_as: string;
  created_at: string;
  release_at: string;
  status: string;
  result?: string;
}

export interface Contact {
  id: string;
  label: string;
  address: string;
}

async function call<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${ACCOUNT_API_URL}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.body ? { "content-type": "application/json" } : {}),
    },
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`);
  return body as T;
}

export const accountApi = {
  register: (t: string, walletAddress?: string) =>
    call<Account>(t, "/app/account", {
      method: "POST",
      body: JSON.stringify(walletAddress ? { wallet_address: walletAddress } : {}),
    }),
  contacts: (t: string) =>
    call<{ contacts: Contact[] }>(t, "/app/contacts").then((r) => r.contacts),
  pending: (t: string) => call<{ items: Pending[] }>(t, "/app/pending").then((r) => r.items),
  getPending: (t: string, id: string) => call<Pending>(t, `/app/pending/${encodeURIComponent(id)}`),
  decide: (t: string, id: string, approve: boolean, result?: Record<string, unknown>) =>
    call<Pending>(t, `/app/pending/${encodeURIComponent(id)}/decision`, {
      method: "POST",
      body: JSON.stringify({ approve, result }),
    }),
  payments: (t: string, status?: string) =>
    call<{ items: QueuedPayment[] }>(t, `/app/payments${status ? `?status=${status}` : ""}`).then(
      (r) => r.items,
    ),
  cancel: (t: string, id: string) =>
    call<{ cancelled: boolean; message?: string }>(
      t,
      `/app/payments/${encodeURIComponent(id)}/cancel`,
      {
        method: "POST",
      },
    ),
};
