/**
 * The Sera SOR `Intent` as EIP-712 typed data, shaped for Privy's
 * `eth_signTypedData_v4` RPC (`primary_type`, snake case) and for viem.
 *
 * The field list and order must match what Sera verifies and what the Privy
 * policy declares, or Privy will not match the rule and will deny the signature.
 */

export const INTENT_FIELDS = [
  { name: "taker", type: "address" },
  { name: "inputToken", type: "address" },
  { name: "outputToken", type: "address" },
  { name: "maxInputAmount", type: "uint256" },
  { name: "minOutputAmount", type: "uint256" },
  { name: "recipient", type: "address" },
  { name: "initialDepositAmount", type: "uint256" },
  { name: "uuid", type: "uint256" },
  { name: "deadline", type: "uint48" },
] as const;

export const PERMIT_FIELDS = [
  { name: "owner", type: "address" },
  { name: "spender", type: "address" },
  { name: "value", type: "uint256" },
  { name: "nonce", type: "uint256" },
  { name: "deadline", type: "uint256" },
] as const;

export interface SeraIntent {
  taker: string;
  inputToken: string;
  outputToken: string;
  maxInputAmount: string;
  minOutputAmount: string;
  recipient: string;
  initialDepositAmount: string;
  uuid: string;
  deadline: number;
}

export interface SeraConfig {
  chain_id: number;
  sera_address: string;
  vault_address?: string;
  sor_address?: string;
}

export interface TypedDataDomain {
  name: string;
  version: string;
  chainId: number;
  verifyingContract: string;
}

export function intentDomain(config: SeraConfig): TypedDataDomain {
  return {
    name: "Sera",
    version: "1",
    chainId: config.chain_id,
    verifyingContract: config.sera_address,
  };
}

/** Typed data in the shape Privy's RPC expects (`primary_type`). */
export function intentTypedDataForPrivy(config: SeraConfig, intent: SeraIntent) {
  return {
    domain: intentDomain(config),
    types: { Intent: INTENT_FIELDS.map((f) => ({ ...f })) },
    primary_type: "Intent",
    message: { ...intent },
  };
}

/** Same typed data in viem's shape (`primaryType`), for local verification. */
export function intentTypedDataForViem(config: SeraConfig, intent: SeraIntent) {
  return {
    domain: { ...intentDomain(config), verifyingContract: config.sera_address as `0x${string}` },
    types: { Intent: INTENT_FIELDS.map((f) => ({ ...f })) },
    primaryType: "Intent" as const,
    message: {
      ...intent,
      taker: intent.taker as `0x${string}`,
      inputToken: intent.inputToken as `0x${string}`,
      outputToken: intent.outputToken as `0x${string}`,
      recipient: intent.recipient as `0x${string}`,
      maxInputAmount: BigInt(intent.maxInputAmount),
      minOutputAmount: BigInt(intent.minOutputAmount),
      initialDepositAmount: BigInt(intent.initialDepositAmount),
      uuid: BigInt(intent.uuid),
      deadline: Number(intent.deadline),
    },
  };
}
