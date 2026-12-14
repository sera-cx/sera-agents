/**
 * Subset of the x402 v2 wire types used by the `fx` scheme, plus the
 * `fx`/`sera-intent` payload. See ../../x402/fx/scheme_fx_evm.md.
 */
import { z } from "zod";

export const SCHEME = "fx" as const;
export const ATM_SERA_INTENT = "sera-intent" as const;

const addr = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "address");
const uint = z.string().regex(/^\d+$/, "uint as decimal string");
const hex = z.string().regex(/^0x[0-9a-fA-F]*$/, "hex");

export const PaymentRequirementsSchema = z.object({
  scheme: z.string(),
  network: z.string(),
  amount: uint,
  asset: addr,
  payTo: addr,
  maxTimeoutSeconds: z.number().int().positive(),
  extra: z
    .object({
      assetTransferMethod: z.string().optional(),
      seraApi: z.string().url().optional(),
      sera: addr.optional(),
      acceptedAssets: z.array(addr).optional(),
      quoteUrl: z.string().url().optional(),
    })
    .passthrough()
    .optional(),
});
export type PaymentRequirements = z.infer<typeof PaymentRequirementsSchema>;

export const IntentSchema = z.object({
  taker: addr,
  inputToken: addr,
  outputToken: addr,
  maxInputAmount: uint,
  minOutputAmount: uint,
  recipient: addr,
  initialDepositAmount: uint,
  uuid: uint,
  deadline: z.number().int().positive(),
});
export type Intent = z.infer<typeof IntentSchema>;

export const FxPayloadSchema = z.object({
  quoteId: z.string().min(1),
  intent: IntentSchema,
  signature: hex,
  permit: z.object({ signature: hex, deadline: z.number().int().positive() }).optional(),
});
export type FxPayload = z.infer<typeof FxPayloadSchema>;

export const PaymentPayloadSchema = z.object({
  x402Version: z.literal(2),
  resource: z.unknown().optional(),
  accepted: PaymentRequirementsSchema,
  payload: z.unknown(),
});
export type PaymentPayload = z.infer<typeof PaymentPayloadSchema>;

export const FacilitatorRequestSchema = z.object({
  x402Version: z.literal(2),
  paymentPayload: PaymentPayloadSchema,
  paymentRequirements: PaymentRequirementsSchema,
});
export type FacilitatorRequest = z.infer<typeof FacilitatorRequestSchema>;

export interface VerifyResponse {
  isValid: boolean;
  invalidReason?: string;
  payer?: string;
}

export interface SettleResponse {
  success: boolean;
  errorReason?: string;
  payer?: string;
  transaction: string;
  network: string;
  amount?: string;
  extra?: {
    fx?: {
      inputAsset: string;
      inputAmount: string;
      outputAmount?: string;
      tradeId?: string;
      settlement?: string;
    };
  };
}

/** EIP-712 types for Sera's SOR Intent (SeraLib.INTENT_TYPEHASH). */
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

export function seraDomain(chainId: number, sera: `0x${string}`) {
  return { name: "Sera", version: "1", chainId, verifyingContract: sera } as const;
}

export function intentMessage(i: Intent) {
  return {
    taker: i.taker as `0x${string}`,
    inputToken: i.inputToken as `0x${string}`,
    outputToken: i.outputToken as `0x${string}`,
    maxInputAmount: BigInt(i.maxInputAmount),
    minOutputAmount: BigInt(i.minOutputAmount),
    recipient: i.recipient as `0x${string}`,
    initialDepositAmount: BigInt(i.initialDepositAmount),
    uuid: BigInt(i.uuid),
    deadline: i.deadline,
  };
}

/** CAIP-2 `eip155:<id>` → chain id, or null. */
export function chainIdOf(network: string): number | null {
  const m = /^eip155:(\d+)$/.exec(network);
  return m ? Number(m[1]) : null;
}

export const eqAddr = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
