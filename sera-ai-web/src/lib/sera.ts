/** Sera's public API (no key needed) and on-chain balances, from the browser. */
import { type Address, createPublicClient, erc20Abi, formatUnits, http, parseUnits } from "viem";
import { mainnet, sepolia } from "viem/chains";
import { NETWORK, RPC_URL, SERA_API_URL } from "./config";

export { assetClass } from "./assets";

export interface SeraToken {
  address: Address;
  symbol: string;
  decimals: number;
  currency: string;
}

export interface SeraConfig {
  chain_id: number;
  sera_address: Address;
}

const get = async <T>(p: string): Promise<T> => {
  const r = await fetch(`${SERA_API_URL}${p}`);
  if (!r.ok) throw new Error(`Sera ${p} failed (${r.status})`);
  return (await r.json()) as T;
};

let tokensCache: Promise<SeraToken[]> | undefined;
export function seraTokens(): Promise<SeraToken[]> {
  tokensCache ??= get<{ tokens: SeraToken[] }>("/tokens")
    .then((r) => r.tokens)
    .catch((e) => {
      tokensCache = undefined;
      throw e;
    });
  return tokensCache;
}

export const seraConfig = () => get<SeraConfig>("/config");

export const chain = NETWORK === "mainnet" ? mainnet : sepolia;
export const publicClient = createPublicClient({
  chain,
  transport: http(RPC_URL, { batch: true }),
});

export interface Holding {
  token: SeraToken;
  raw: bigint;
  amount: string;
}

/** Every Sera token the wallet holds, in one multicall. */
export async function holdings(owner: Address): Promise<Holding[]> {
  const tokens = await seraTokens();
  const results = await publicClient.multicall({
    allowFailure: true,
    contracts: tokens.map((t) => ({
      address: t.address,
      abi: erc20Abi,
      functionName: "balanceOf" as const,
      args: [owner] as const,
    })),
  });
  return tokens
    .map((token, i) => {
      const r = results[i];
      const raw = r.status === "success" ? (r.result as bigint) : 0n;
      return { token, raw, amount: formatUnits(raw, token.decimals) };
    })
    .filter((h) => h.raw > 0n);
}

export interface CurrencyGroup {
  currency: string;
  total: number;
  holdings: Holding[];
}

/** Holdings grouped by the currency they track, biggest first. */
export function groupByCurrency(hs: Holding[]): CurrencyGroup[] {
  const by = new Map<string, Holding[]>();
  for (const h of hs) by.set(h.token.currency, [...(by.get(h.token.currency) ?? []), h]);
  return [...by.entries()]
    .map(([currency, list]) => ({
      currency,
      total: list.reduce((s, h) => s + Number(h.amount), 0),
      holdings: list.sort((a, b) => Number(b.amount) - Number(a.amount)),
    }))
    .sort((a, b) => (a.currency === "USD" ? -1 : b.currency === "USD" ? 1 : b.total - a.total));
}

/** The Sera Intent typed-data fields, in the exact order Sera signs (sera-guardian/src/intent.ts). */
export const INTENT_TYPES = {
  Intent: [
    { name: "taker", type: "address" },
    { name: "inputToken", type: "address" },
    { name: "outputToken", type: "address" },
    { name: "maxInputAmount", type: "uint256" },
    { name: "minOutputAmount", type: "uint256" },
    { name: "recipient", type: "address" },
    { name: "initialDepositAmount", type: "uint256" },
    { name: "uuid", type: "uint256" },
    { name: "deadline", type: "uint48" },
  ],
} as const;

export interface SwapQuote {
  uuid: string;
  route_params: {
    taker: string;
    inputToken: string;
    outputToken: string;
    maxInputAmount: string;
    minOutputAmount: string;
    recipient: string;
    initialDepositAmount: string;
    uuid: string;
    deadline: string | number;
  };
  permit?: {
    eip712?: {
      domain: Record<string, unknown>;
      types: Record<string, Array<{ name: string; type: string }>>;
      primaryType: string;
      message: Record<string, unknown>;
    };
  };
  [k: string]: unknown;
}

/** A gasless Sera swap that pays `recipient` (they get `to`, the user pays `from`). */
export async function quoteSwap(args: {
  from: SeraToken;
  to: SeraToken;
  amount: string;
  owner: Address;
  recipient: Address;
}): Promise<SwapQuote> {
  const { timestamp } = await get<{ timestamp: number }>("/system/time");
  const r = await fetch(`${SERA_API_URL}/swap/quote`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      from_token: args.from.address,
      to_token: args.to.address,
      from_amount: parseUnits(args.amount, args.from.decimals).toString(),
      owner_address: args.owner,
      recipient: args.recipient,
      expiration: Number(timestamp) + 120,
      gas_mode: "receive_less",
    }),
  });
  const body = (await r.json().catch(() => ({}))) as SwapQuote & { detail?: unknown };
  if (!r.ok || !body.route_params) {
    const d = body.detail as { error?: string } | string | undefined;
    const code = typeof d === "string" ? d : d?.error;
    throw new Error(
      code === "no_liquidity"
        ? "Sera has no liquidity for this pair right now."
        : `Sera couldn't quote this (${code ?? r.status}).`,
    );
  }
  return body;
}

export async function submitSwap(body: {
  uuid: string;
  signature: string;
  permit_signature?: string;
  permit_deadline?: number;
}): Promise<{ success?: boolean; trade_id?: string; status?: string }> {
  const r = await fetch(`${SERA_API_URL}/swap`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const out = (await r.json().catch(() => ({}))) as { trade_id?: string; detail?: unknown };
  if (!r.ok || !out.trade_id) throw new Error(`Sera did not accept the payment (${r.status}).`);
  return out;
}
