/**
 * One-call payer for assistants: fetch a URL, and if it answers 402 with an
 * `fx` offer, quote, ask for approval, sign and retry with PAYMENT-SIGNATURE.
 * The wallet can be any viem account, such as a Privy embedded wallet whose
 * session signer is limited by Privy policies.
 */
import type { Account, WalletClient } from "viem";
import { createFxPayment } from "./client.js";
import type { FxQuote } from "./quote.js";
import { SeraClient } from "./sera.js";
import { chainIdOf, type PaymentRequirements } from "./types.js";

/** Official Sera APIs. A seller's extra.seraApi is ignored: the payer picks the API it trusts. */
export const SERA_API_BY_CHAIN: Record<number, string> = {
  1: "https://api.sera.cx/api/v1",
  11155111: "https://api-testnet.sera.cx/api/v1",
};

export interface PayWithFxOptions {
  wallet: WalletClient & { account: Account };
  /** Token the payer spends, e.g. its USDC address. */
  inputToken: string;
  /** Return false to cancel. Called before anything is signed. */
  approve: (quote: FxQuote, requirements: PaymentRequirements) => boolean | Promise<boolean>;
  /** Only pay on these CAIP-2 networks. Default: any network the seller offers. */
  networks?: string[];
  /** Sera API base to use instead of the official one for the network. */
  seraApi?: string;
  /** Ready-made Sera client (takes precedence over seraApi). */
  sera?: SeraClient;
  fetch?: typeof fetch;
}

export interface PayWithFxResult {
  response: Response;
  /** Set when a payment was made. */
  paid?: { requirements: PaymentRequirements; settlement?: unknown };
}

const b64json = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");
const fromB64 = (s: string) => JSON.parse(Buffer.from(s, "base64").toString());

export async function payWithFx(
  url: string,
  init: RequestInit,
  opts: PayWithFxOptions,
): Promise<PayWithFxResult> {
  const f = opts.fetch ?? fetch;
  const first = await f(url, init);
  if (first.status !== 402) return { response: first };
  const header = first.headers.get("payment-required");
  if (!header) return { response: first };
  const pr = fromB64(header) as { accepts?: PaymentRequirements[]; resource?: unknown };
  const req = (pr.accepts ?? []).find(
    (a) => a.scheme === "fx" && (!opts.networks || opts.networks.includes(a.network)),
  );
  if (!req) return { response: first };
  const chainId = chainIdOf(req.network);
  const api = opts.seraApi ?? (chainId != null ? SERA_API_BY_CHAIN[chainId] : undefined);
  if (!opts.sera && !api) throw new Error(`no Sera API known for ${req.network}`);

  const payment = await createFxPayment({
    requirements: req,
    inputToken: opts.inputToken,
    wallet: opts.wallet,
    sera: opts.sera ?? new SeraClient(api as string),
    resource: pr.resource,
    approve: opts.approve,
  });
  const headers = new Headers(init.headers);
  headers.set("PAYMENT-SIGNATURE", b64json(payment));
  const response = await f(url, { ...init, headers });
  const pres = response.headers.get("payment-response");
  return {
    response,
    paid: { requirements: req, settlement: pres ? fromB64(pres) : undefined },
  };
}
