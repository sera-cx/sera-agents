/**
 * Payer-side helper: turn an `fx` PaymentRequirements into a signed
 * PaymentPayload. Works with any viem account (local key, Privy, Safe via
 * EIP-1271-capable wallet client).
 */
import type { Account, WalletClient } from "viem";
import { quoteExactOutput } from "./quote.js";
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
}): Promise<PaymentPayload & { payload: FxPayload }> {
  const { requirements: r, wallet, sera } = args;
  const chainId = chainIdOf(r.network);
  if (chainId == null) throw new Error(`unsupported network ${r.network}`);
  const cfg = await sera.getConfig();
  if (cfg.chain_id !== chainId)
    throw new Error("Sera API is on a different chain than the requirements");
  const payer = wallet.account.address;

  const q = await quoteExactOutput(sera, { requirements: r, payer, inputToken: args.inputToken });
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
