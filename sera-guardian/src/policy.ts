/**
 * Builds the Privy policy that backs a Sera allowance.
 *
 * The policy is the hard floor under the Guardian: even if the Guardian or the
 * agent is compromised, Privy will only sign
 *   - Sera Intents on Sera's contract and chain, to allowlisted recipients,
 *     with the input token and amount capped per payment;
 *   - EIP-2612 permits for the same tokens, to Sera's spender only, capped;
 *   - ERC-20 `transfer` transactions on the allowed tokens, to allowlisted
 *     recipients, capped, with no ETH value;
 * and nothing at all after the allowance expires. Anything else is denied,
 * because Privy denies by default.
 *
 * What the policy cannot do: monthly totals across typed-data signatures
 * (Privy aggregations only cover eth_signTransaction and eth_signUserOperation,
 * over at most 72 hours), approval tiers and the cancel window. The Guardian
 * enforces those.
 *
 * Who can change the policy is set by `owner`. Pass the user's Privy user id so
 * that any change needs the user's own signature, or a 2-of-3 Sera key quorum id
 * for Sera-managed allowances. Never leave a policy without an owner: an
 * ownerless policy can be changed with the app secret alone.
 */
import { getAddress } from "viem";
import { INTENT_FIELDS, PERMIT_FIELDS } from "./intent.js";

export interface AllowedToken {
  symbol: string;
  address: string;
  /** Per-payment cap in the token's atomic units (e.g. 50 USDC = "50000000"). */
  perPaymentCapRaw: string;
}

export interface PolicyInput {
  name?: string;
  chainId: number;
  /** `sera_address` from GET /config: the EIP-712 verifying contract for Intents. */
  seraAddress: string;
  /** `spender` from a Sera quote's permit envelope. Omit to disallow permits. */
  permitSpender?: string;
  tokens: AllowedToken[];
  /** Saved recipients the agent may pay. At most 50 (Privy allows 100 values per `in`, we send two spellings). */
  recipients: string[];
  /** Unix seconds after which nothing is signed. */
  expiresAt: number;
  /** Allow plain ERC-20 transfers as well as Sera swaps. Default true. */
  allowTransfers?: boolean;
  /**
   * Who can change the policy: the user (production), a Sera key quorum, or a
   * P-256 public key (tests and the proof script).
   */
  owner: { user_id: string } | { key_quorum_id: string } | { public_key: string };
}

const ERC20_TRANSFER_ABI = [
  {
    type: "function",
    name: "transfer",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

export const MAX_RECIPIENTS = 50;

/**
 * Both EIP-55 and lowercase spellings, so the `in` match does not depend on
 * how Privy or the caller normalises address case. The proof script checks the
 * deny path, so a mismatch shows up as a failed proof, not a silent allow.
 */
function addressForms(addrs: string[]): string[] {
  const out = new Set<string>();
  for (const a of addrs) {
    const c = getAddress(a);
    out.add(c);
    out.add(c.toLowerCase());
  }
  return [...out];
}

function assertUint(name: string, v: string) {
  if (!/^\d+$/.test(v))
    throw new Error(`${name} must be a non-negative integer string, got "${v}"`);
}

const intentTyped = {
  types: { Intent: INTENT_FIELDS.map((f) => ({ ...f })) },
  primary_type: "Intent",
};
const permitTyped = {
  types: { Permit: PERMIT_FIELDS.map((f) => ({ ...f })) },
  primary_type: "Permit",
};

export function buildSeraAllowancePolicy(input: PolicyInput) {
  if (input.recipients.length === 0) throw new Error("At least one recipient is required");
  if (input.recipients.length > MAX_RECIPIENTS) {
    throw new Error(
      `At most ${MAX_RECIPIENTS} recipients per policy, got ${input.recipients.length}`,
    );
  }
  if (input.tokens.length === 0) throw new Error("At least one token is required");
  if (!Number.isInteger(input.expiresAt) || input.expiresAt <= 0)
    throw new Error("expiresAt must be unix seconds");
  for (const t of input.tokens) assertUint(`${t.symbol} perPaymentCapRaw`, t.perPaymentCapRaw);

  const recipients = addressForms(input.recipients);
  const chainId = String(input.chainId);
  const notExpired = {
    field_source: "system",
    field: "current_unix_timestamp",
    operator: "lte",
    value: String(input.expiresAt),
  };

  const rules: Array<Record<string, unknown>> = [];

  for (const t of input.tokens) {
    const token = addressForms([t.address]);
    rules.push({
      name: `Sera swap from ${t.symbol} to a saved recipient`,
      method: "eth_signTypedData_v4",
      action: "ALLOW",
      conditions: [
        {
          field_source: "ethereum_typed_data_domain",
          field: "chainId",
          operator: "eq",
          value: chainId,
        },
        {
          field_source: "ethereum_typed_data_domain",
          field: "verifyingContract",
          operator: "in",
          value: addressForms([input.seraAddress]),
        },
        {
          field_source: "ethereum_typed_data_message",
          typed_data: intentTyped,
          field: "inputToken",
          operator: "in",
          value: token,
        },
        {
          field_source: "ethereum_typed_data_message",
          typed_data: intentTyped,
          field: "maxInputAmount",
          operator: "lte",
          value: t.perPaymentCapRaw,
        },
        {
          field_source: "ethereum_typed_data_message",
          typed_data: intentTyped,
          field: "recipient",
          operator: "in",
          value: recipients,
        },
        notExpired,
      ],
    });

    if (input.permitSpender) {
      rules.push({
        name: `Exact ${t.symbol} permit to Sera`,
        method: "eth_signTypedData_v4",
        action: "ALLOW",
        conditions: [
          {
            field_source: "ethereum_typed_data_domain",
            field: "chainId",
            operator: "eq",
            value: chainId,
          },
          {
            field_source: "ethereum_typed_data_domain",
            field: "verifyingContract",
            operator: "in",
            value: token,
          },
          {
            field_source: "ethereum_typed_data_message",
            typed_data: permitTyped,
            field: "spender",
            operator: "in",
            value: addressForms([input.permitSpender]),
          },
          {
            field_source: "ethereum_typed_data_message",
            typed_data: permitTyped,
            field: "value",
            operator: "lte",
            value: t.perPaymentCapRaw,
          },
          notExpired,
        ],
      });
    }

    if (input.allowTransfers !== false) {
      rules.push({
        name: `${t.symbol} transfer to a saved recipient`,
        method: "eth_signTransaction",
        action: "ALLOW",
        conditions: [
          { field_source: "ethereum_transaction", field: "to", operator: "in", value: token },
          {
            field_source: "ethereum_transaction",
            field: "chain_id",
            operator: "eq",
            value: chainId,
          },
          { field_source: "ethereum_transaction", field: "value", operator: "eq", value: "0" },
          {
            field_source: "ethereum_calldata",
            abi: ERC20_TRANSFER_ABI,
            field: "transfer.to",
            operator: "in",
            value: recipients,
          },
          {
            field_source: "ethereum_calldata",
            abi: ERC20_TRANSFER_ABI,
            field: "transfer.amount",
            operator: "lte",
            value: t.perPaymentCapRaw,
          },
          notExpired,
        ],
      });
    }
  }

  const ownerFields =
    "key_quorum_id" in input.owner
      ? { owner_id: input.owner.key_quorum_id }
      : { owner: input.owner };

  return {
    version: "1.0" as const,
    name: (input.name ?? "Sera allowance").slice(0, 100),
    chain_type: "ethereum" as const,
    rules,
    ...ownerFields,
  };
}
