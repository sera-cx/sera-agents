/**
 * Transactions for the Activity list: ERC-20 Transfer logs of Sera tokens to
 * and from the wallet, joined by transaction so a conversion shows as one row.
 *
 * Public RPCs cap eth_getLogs (publicnode: 10 addresses, 50,000 blocks), so
 * this reads the tokens the wallet holds plus the main ones, over the last
 * ~7 days. A dedicated RPC (NEXT_PUBLIC_RPC_URL) can read further back.
 */
import { type Address, formatUnits, type Hash, parseAbiItem } from "viem";
import { publicClient, type SeraToken, seraTokens } from "./sera";

const TRANSFER = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);
const MAIN = ["USDC", "USDT", "MYRT", "EURC", "SGDT"];
const SPAN = 49_000n;

export interface Leg {
  token: SeraToken;
  amount: string;
  counterparty: Address;
}

export interface Tx {
  hash: Hash;
  block: bigint;
  time?: number;
  kind: "sent" | "received" | "converted";
  out?: Leg;
  in?: Leg;
}

export async function recentActivity(owner: Address, heldSymbols: string[]): Promise<Tx[]> {
  const tokens = await seraTokens();
  const pick = tokens.filter((t) => heldSymbols.includes(t.symbol) || MAIN.includes(t.symbol));
  const latest = await publicClient.getBlockNumber();
  const fromBlock = latest > SPAN ? latest - SPAN : 0n;
  const chunks: SeraToken[][] = [];
  for (let i = 0; i < pick.length; i += 10) chunks.push(pick.slice(i, i + 10));

  const queries = chunks.flatMap((c) =>
    (["from", "to"] as const).map((dir) =>
      publicClient
        .getLogs({
          address: c.map((t) => t.address),
          event: TRANSFER,
          args: dir === "from" ? { from: owner } : { to: owner },
          fromBlock,
          toBlock: latest,
        })
        .catch(() => []),
    ),
  );
  const logs = (await Promise.all(queries)).flat();
  const byAddr = new Map(tokens.map((t) => [t.address.toLowerCase(), t]));
  const me = owner.toLowerCase();

  const txs = new Map<Hash, Tx>();
  for (const l of logs) {
    const token = byAddr.get(l.address.toLowerCase());
    if (!token || !l.transactionHash || l.blockNumber == null) continue;
    const { from, to, value } = l.args;
    if (!from || !to || value == null || value === 0n) continue;
    const tx = txs.get(l.transactionHash) ?? {
      hash: l.transactionHash,
      block: l.blockNumber,
      kind: "sent" as const,
    };
    const leg = { token, amount: formatUnits(value, token.decimals) };
    if (from.toLowerCase() === me && to.toLowerCase() !== me)
      tx.out ??= { ...leg, counterparty: to };
    else if (to.toLowerCase() === me && from.toLowerCase() !== me)
      tx.in ??= { ...leg, counterparty: from };
    tx.kind = tx.out && tx.in ? "converted" : tx.in ? "received" : "sent";
    txs.set(l.transactionHash, tx);
  }

  const list = [...txs.values()]
    .filter((t) => t.in || t.out)
    .sort((a, b) => Number(b.block - a.block))
    .slice(0, 50);
  const blocks = [...new Set(list.map((t) => t.block))];
  const times = new Map<bigint, number>();
  await Promise.all(
    blocks.map((b) =>
      publicClient
        .getBlock({ blockNumber: b })
        .then((blk) => times.set(b, Number(blk.timestamp) * 1000))
        .catch(() => undefined),
    ),
  );
  for (const t of list) t.time = times.get(t.block);
  return list;
}
