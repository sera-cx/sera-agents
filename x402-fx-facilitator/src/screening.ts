/**
 * Sanctions screening of the payer and the seller before verify/settle pass.
 * Returns the first blocked address, or null.
 *
 * - chainalysisOracle: Chainalysis' free on-chain Sanctions Oracle (OFAC SDN
 *   crypto addresses). Ethereum mainnet only; there is no Sepolia deployment.
 * - denylist: a static list, e.g. Sera's own compliance list.
 * Fail closed: an RPC error blocks the payment.
 */
import { type PublicClient, parseAbi } from "viem";

export type Screen = (addresses: string[]) => Promise<string | null>;

export const CHAINALYSIS_SANCTIONS_ORACLE = "0x40C57923924B5c5c5455c48D93317139ADDaC8fb";
const ORACLE_ABI = parseAbi(["function isSanctioned(address addr) view returns (bool)"]);

export function chainalysisOracle(
  client: PublicClient,
  oracle = CHAINALYSIS_SANCTIONS_ORACLE,
): Screen {
  return async (addresses) => {
    for (const a of addresses) {
      const hit = await client.readContract({
        address: oracle as `0x${string}`,
        abi: ORACLE_ABI,
        functionName: "isSanctioned",
        args: [a as `0x${string}`],
      });
      if (hit) return a;
    }
    return null;
  };
}

export function denylist(list: Iterable<string>): Screen {
  const set = new Set([...list].map((a) => a.trim().toLowerCase()).filter(Boolean));
  return async (addresses) => addresses.find((a) => set.has(a.toLowerCase())) ?? null;
}

export function allOf(...screens: Screen[]): Screen {
  return async (addresses) => {
    for (const s of screens) {
      const hit = await s(addresses);
      if (hit) return hit;
    }
    return null;
  };
}
