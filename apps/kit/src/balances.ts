import { type Address, erc20Abi } from "viem";
import type { SeraToken } from "./api";
import type { Network } from "./config";
import { publicClient } from "./pay";

/** ERC-20 balances for a set of tokens, read from a public RPC in one multicall. */
export async function balancesOf(
  network: Network,
  tokens: SeraToken[],
  owner: Address,
): Promise<Map<string, bigint>> {
  const client = publicClient(network);
  const res = await client.multicall({
    contracts: tokens.map((t) => ({
      address: t.address,
      abi: erc20Abi,
      functionName: "balanceOf" as const,
      args: [owner] as const,
    })),
    allowFailure: true,
  });
  const out = new Map<string, bigint>();
  res.forEach((r, i) => {
    if (r.status === "success") out.set(tokens[i].symbol, r.result as bigint);
  });
  return out;
}
