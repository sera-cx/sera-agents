// The one money path every starter app uses.
//
//   quote  →  (permit or approve, only if Sera asks)  →  sign Intent  →  submit
//
// Cross-currency payments go through a Sera Swap Intent whose `recipient` is
// the payee, so the payer's wallet signs once and Sera settles straight to the
// payee (gasless for the payer). Same-token payments are a plain ERC-20
// transfer from the payer's wallet (needs a little ETH for gas).
//
// Nothing here holds funds or keys. Every step that moves money is a
// signature or transaction from the user's own wallet.
import { type Address, createPublicClient, erc20Abi, type Hex, http } from "viem";
import { type Eip712Payload, SeraClient, SeraError, type SeraToken, type SwapQuote } from "./api";
import type { Network } from "./config";
import { INTENT_TYPES } from "./intent";

export interface Signer {
  address: Address;
  /** eth_signTypedData_v4 from the user's wallet. */
  signTypedData(payload: Eip712Payload): Promise<Hex>;
  /** Send an ERC-20 transfer or approve from the user's wallet. */
  writeErc20(token: Address, fn: "transfer" | "approve", to: Address, amount: bigint): Promise<Hex>;
}

export type PayStep =
  | { kind: "quoting" }
  | { kind: "quoted"; quote: SwapQuote }
  | { kind: "permit" }
  | { kind: "approve"; hash?: Hex }
  | { kind: "sign" }
  | { kind: "submitting" }
  | { kind: "transfer"; hash?: Hex }
  | { kind: "done"; result: PayResult };

export interface PayResult {
  via: "sera-intent" | "transfer";
  tradeId?: string;
  txHash?: Hex;
  amountIn: bigint;
  /** Guaranteed minimum the payee receives. */
  amountOut: bigint;
}

export interface PayRequest {
  from: SeraToken;
  to: SeraToken;
  recipient: Address;
  /** Exact amount the payee must receive, in `to` raw units. */
  amountOut: bigint;
  /** Quote validity, seconds. Default 10 minutes. */
  ttlSeconds?: number;
}

const now = () => Math.floor(Date.now() / 1000);

/**
 * Sera quotes are exact-input. Find the input that delivers at least
 * `amountOut` (after Sera's gas fee) in a few re-quotes.
 */
export async function quoteForOutput(
  client: SeraClient,
  req: PayRequest & { owner: Address },
): Promise<SwapQuote> {
  const ask = (fromAmount: bigint) =>
    client.quote({
      from_token: req.from.address,
      to_token: req.to.address,
      from_amount: fromAmount.toString(),
      owner_address: req.owner,
      recipient: req.recipient,
      expiration: now() + (req.ttlSeconds ?? 600),
    });

  // Probe at a size that clears Sera's minimum and the gas fee, scaled to the
  // decimals gap, then solve for the input and refine.
  const decGap = req.from.decimals - req.to.decimals;
  let guess =
    decGap >= 0 ? req.amountOut * 10n ** BigInt(decGap) : req.amountOut / 10n ** BigInt(-decGap);
  const floor = BigInt(req.from.min_trade_amount_raw || "0");
  if (guess < floor) guess = floor;
  if (guess === 0n) guess = 1n;

  let q = await ask(guess);
  for (let i = 0; i < 5; i++) {
    const inAmt = BigInt(q.route_params.maxInputAmount);
    const out = BigInt(q.route_params.minOutputAmount);
    if (out >= req.amountOut && out - req.amountOut <= req.amountOut / 500n + 1n) return q;
    if (out === 0n) {
      guess = inAmt * 4n;
    } else {
      // Output is roughly linear in input after the fixed gas fee, so solve
      // on the marginal rate from the before-gas numbers when Sera gives them.
      const gasOut = q.quote_breakdown
        ? BigInt(q.quote_breakdown.output_amount_before_gas) -
          BigInt(q.quote_breakdown.output_amount_after_gas)
        : 0n;
      const grossOut = out + gasOut;
      const target = req.amountOut + gasOut;
      guess = (inAmt * target) / (grossOut || 1n) + 1n;
      guess += guess / 2000n; // 0.05% headroom for rounding
    }
    q = await ask(guess);
  }
  if (BigInt(q.route_params.minOutputAmount) < req.amountOut) {
    throw new SeraError("Could not find a quote that covers the full amount", "http");
  }
  return q;
}

/** Check a quote is the payment we asked for before the user signs it. */
export function assertQuoteMatches(q: SwapQuote, req: PayRequest, owner: Address) {
  const p = q.route_params;
  const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (!eq(p.taker, owner)) throw new Error("Quote taker is not your wallet");
  if (!eq(p.recipient, req.recipient)) throw new Error("Quote recipient does not match payee");
  if (!eq(p.inputToken, req.from.address) || !eq(p.outputToken, req.to.address)) {
    throw new Error("Quote tokens do not match");
  }
  if (BigInt(p.minOutputAmount) < req.amountOut) throw new Error("Quote pays less than asked");
}

export async function pay(
  network: Network,
  signer: Signer,
  req: PayRequest,
  onStep: (s: PayStep) => void = () => {},
  opts: { quote?: SwapQuote } = {},
): Promise<PayResult> {
  if (req.from.address.toLowerCase() === req.to.address.toLowerCase()) {
    onStep({ kind: "transfer" });
    const hash = await signer.writeErc20(
      req.from.address,
      "transfer",
      req.recipient,
      req.amountOut,
    );
    onStep({ kind: "transfer", hash });
    await publicClient(network).waitForTransactionReceipt({ hash });
    const result: PayResult = {
      via: "transfer",
      txHash: hash,
      amountIn: req.amountOut,
      amountOut: req.amountOut,
    };
    onStep({ kind: "done", result });
    return result;
  }

  const client = new SeraClient(network);
  onStep({ kind: "quoting" });
  let q = opts.quote ?? (await quoteForOutput(client, { ...req, owner: signer.address }));
  if (q.expires_at < now() + 15)
    q = await quoteForOutput(client, { ...req, owner: signer.address });
  assertQuoteMatches(q, req, signer.address);
  onStep({ kind: "quoted", quote: q });

  let permitSignature: Hex | undefined;
  let permitDeadline: number | undefined;
  if (q.permit?.permit_required) {
    if (q.permit.permit_supported && q.permit.eip712) {
      onStep({ kind: "permit" });
      permitSignature = await signer.signTypedData(q.permit.eip712);
      permitDeadline = Number(q.permit.eip712.message.deadline);
    } else {
      onStep({ kind: "approve" });
      const amount = BigInt(q.permit.value_raw);
      const hash = await signer.writeErc20(req.from.address, "approve", q.permit.spender, amount);
      onStep({ kind: "approve", hash });
      await publicClient(network).waitForTransactionReceipt({ hash });
    }
  }

  onStep({ kind: "sign" });
  const signature = await signer.signTypedData({
    domain: {
      name: "Sera",
      version: "1",
      chainId: network.chain.id,
      verifyingContract: await seraContract(network),
    },
    types: INTENT_TYPES,
    primaryType: "Intent",
    message: q.route_params as unknown as Record<string, unknown>,
  });

  onStep({ kind: "submitting" });
  const res = await client.submitSwap({
    uuid: q.uuid,
    signature,
    permit_signature: permitSignature,
    permit_deadline: permitDeadline,
  });
  if (!res.success) throw new SeraError(`Sera did not accept the payment (${res.status})`, "http");
  const result: PayResult = {
    via: "sera-intent",
    tradeId: res.trade_id,
    amountIn: BigInt(q.route_params.maxInputAmount),
    amountOut: BigInt(q.route_params.minOutputAmount),
  };
  onStep({ kind: "done", result });
  return result;
}

const contractCache = new Map<string, `0x${string}`>();
async function seraContract(network: Network): Promise<`0x${string}`> {
  const hit = contractCache.get(network.id);
  if (hit) return hit;
  const res = await fetch(`${network.apiBase}/config`, { credentials: "omit" });
  const cfg = (await res.json()) as { eip712_domain: { verifyingContract: `0x${string}` } };
  contractCache.set(network.id, cfg.eip712_domain.verifyingContract);
  return cfg.eip712_domain.verifyingContract;
}

export function publicClient(network: Network) {
  return createPublicClient({ chain: network.chain, transport: http(network.rpcUrl) });
}

export async function balanceOf(network: Network, token: Address, owner: Address) {
  return publicClient(network).readContract({
    address: token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [owner],
  });
}

/**
 * Has `recipient` received at least `amount` of `token` since `fromBlock`?
 * Reads Transfer logs from a public RPC, so an invoice or bill can show
 * "paid" with no backend.
 */
export async function findPayment(
  network: Network,
  token: Address,
  recipient: Address,
  amount: bigint,
  fromBlock: bigint,
): Promise<{ txHash: Hex; value: bigint } | null> {
  const client = publicClient(network);
  const latest = await client.getBlockNumber();
  const start = fromBlock > latest - 50_000n ? fromBlock : latest - 50_000n;
  const logs = await client.getContractEvents({
    address: token,
    abi: erc20Abi,
    eventName: "Transfer",
    args: { to: recipient },
    fromBlock: start,
    toBlock: latest,
  });
  for (const l of logs) {
    const v = l.args.value ?? 0n;
    if (v >= amount) return { txHash: l.transactionHash, value: v };
  }
  return null;
}

/** Every transfer of `token` into `recipient` since `fromBlock`, newest first. */
export async function listPayments(
  network: Network,
  token: Address,
  recipient: Address,
  fromBlock: bigint,
): Promise<{ txHash: Hex; from: Address; value: bigint; block: bigint }[]> {
  const client = publicClient(network);
  const latest = await client.getBlockNumber();
  const start = fromBlock > latest - 50_000n ? fromBlock : latest - 50_000n;
  const logs = await client.getContractEvents({
    address: token,
    abi: erc20Abi,
    eventName: "Transfer",
    args: { to: recipient },
    fromBlock: start,
    toBlock: latest,
  });
  return logs
    .map((l) => ({
      txHash: l.transactionHash,
      from: l.args.from as Address,
      value: l.args.value ?? 0n,
      block: l.blockNumber,
    }))
    .reverse();
}
