/**
 * Payer-side helper: turn an `fx` PaymentRequirements into a signed
 * PaymentPayload. Works with any viem account (local key, Privy, Safe via
 * EIP-1271-capable wallet client).
 */
import type { Account, WalletClient } from "viem";
import { type FxQuote, quoteExactOutput } from "./quote.js";
import type { SeraClient } from "./sera.js";
import {
  chainIdOf,
  type FxPayload,
  INTENT_TYPES,
  intentMessage,
  type PaymentPayload,
  type PaymentRequirements,
  seraDomain,
} from "./types.js";

export async function createFxPayment(args: {
  requirements: PaymentRequirements;
  inputToken: string;
  wallet: WalletClient & { account: Account };
  sera: SeraClient;
  resource?: unknown;
  /**
   * Called with the quote before anything is signed. Show the cost to the user
   * (or check it against a budget) and return false to cancel.
   */
  approve?: (quote: FxQuote, requirements: PaymentRequirements) => boolean | Promise<boolean>;
}): Promise<PaymentPayload & { payload: FxPayload }> {
  const { requirements: r, wallet, sera } = args;
  const chainId = chainIdOf(r.network);
  if (chainId == null) throw new Error(`unsupported network ${r.network}`);
  const cfg = await sera.getConfig();
  if (cfg.chain_id !== chainId)
    throw new Error("Sera API is on a different chain than the requirements");
  const payer = wallet.account.address;

  const q = await quoteExactOutput(sera, { requirements: r, payer, inputToken: args.inputToken });
  // Never sign an intent the API changed: it must pay payTo at least amount of asset,
  // spend only the chosen token, and be taken by this wallet.
  const i = q.intent;
  const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (
    !eq(i.taker, payer) ||
    !eq(i.recipient, r.payTo) ||
    !eq(i.outputToken, r.asset) ||
    !eq(i.inputToken, args.inputToken) ||
    BigInt(i.minOutputAmount) < BigInt(r.amount)
  )
    throw new Error("Sera quote does not match the payment requirements; refusing to sign");
  if (args.approve && !(await args.approve(q, r)))
    throw new PaymentDeclinedError("payment not approved");
  const signature = await wallet.signTypedData({
    account: wallet.account,
    domain: seraDomain(chainId, cfg.sera_address as `0x${string}`),
    types: INTENT_TYPES,
    primaryType: "Intent",
    message: intentMessage(q.intent),
  });

  let permit: FxPayload["permit"];
  if (q.permit?.eip712) {
    const p = q.permit.eip712;
    const permitSig = await wallet.signTypedData({
      account: wallet.account,
      domain: p.domain as any,
      types: p.types as any,
      primaryType: "Permit",
      message: p.message as any,
    });
    permit = { signature: permitSig, deadline: Number(p.message.deadline) };
  }

  return {
    x402Version: 2,
    resource: args.resource,
    accepted: r,
    payload: { quoteId: q.quoteId, intent: q.intent, signature, ...(permit ? { permit } : {}) },
  };
}

export class PaymentDeclinedError extends Error {}
