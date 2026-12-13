/**
 * Optional chain access. With an RPC URL the facilitator can check EIP-1271
 * signatures, payer balances and the delivered output. Without one it still
 * verifies EOA signatures and every signed field.
 */
import { createPublicClient, http, type PublicClient, parseAbi } from "viem";

const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const VAULT = parseAbi(["function balanceOf(address token, address user) view returns (uint256)"]);
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export interface Chain {
  client: PublicClient;
  walletBalance(token: string, owner: string): Promise<bigint>;
  vaultBalance(vault: string, token: string, owner: string): Promise<bigint>;
  /** Sum of ERC-20 Transfer(asset → payTo) in a successful tx; null if not found/failed. */
  deliveredTo(tx: string, asset: string, payTo: string): Promise<bigint | null>;
}

export function makeChain(rpcUrl: string): Chain {
  const client = createPublicClient({ transport: http(rpcUrl) }) as PublicClient;
  return {
    client,
    walletBalance: (token, owner) =>
      client.readContract({
        address: token as `0x${string}`,
        abi: ERC20,
        functionName: "balanceOf",
        args: [owner as `0x${string}`],
      }),
    vaultBalance: (vault, token, owner) =>
      client.readContract({
        address: vault as `0x${string}`,
        abi: VAULT,
        functionName: "balanceOf",
        args: [token as `0x${string}`, owner as `0x${string}`],
      }),
    async deliveredTo(tx, asset, payTo) {
      const r = await client.waitForTransactionReceipt({
        hash: tx as `0x${string}`,
        timeout: 120_000,
      });
      if (r.status !== "success") return null;
      return sumTransfers(r.logs, asset, payTo);
    },
  };
}

export function sumTransfers(
  logs: ReadonlyArray<{ address: string; topics: readonly string[]; data: string }>,
  asset: string,
  payTo: string,
): bigint {
  const to = `0x${payTo.toLowerCase().slice(2).padStart(64, "0")}`;
  let sum = 0n;
  for (const l of logs) {
    if (l.address.toLowerCase() !== asset.toLowerCase()) continue;
    if (l.topics[0]?.toLowerCase() !== TRANSFER_TOPIC) continue;
    if (l.topics[2]?.toLowerCase() !== to) continue;
    sum += BigInt(l.data);
  }
  return sum;
}
