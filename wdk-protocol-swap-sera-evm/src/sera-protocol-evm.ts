/**
 * Sera swap module for Tether's WDK.
 *
 * Swaps stablecoins (for example USD₮ into MYRT) through Sera's on-chain order
 * book. The wallet signs an EIP-712 `Intent` (and an EIP-2612 `Permit` when the
 * input token supports one); Sera's executor settles it. With `gasMode:
 * "receive_less"` (the default) gas is taken out of the output, so the wallet
 * needs no ETH when the input token supports permits.
 */
import {
  AccountRequiredError,
  SwapError,
  SwapErrorReason,
  SwapProtocol,
} from "@tetherto/wdk-wallet/protocols";

/** Sera REST endpoints by chain id. */
export const SERA_API_BY_CHAIN: Record<number, string> = {
  1: "https://api.sera.cx/api/v1",
  11155111: "https://api-testnet.sera.cx/api/v1",
};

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
};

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

interface SeraQuote {
  uuid: string;
  route_params: SeraIntent;
  permit?: {
    eip712: {
      domain: Record<string, unknown>;
      types: Record<string, Array<{ name: string; type: string }>>;
      primaryType: string;
      message: Record<string, unknown> & { deadline: number | string };
    };
  } | null;
  expires_at: number;
  quote_breakdown?: Record<string, unknown>;
  fee_breakdown?: Record<string, unknown>;
}

export interface SeraProtocolConfig {
  /** Upper bound on the fee, in input-token base units (Sera deducts gas from the trade, not from ETH). */
  swapMaxFee?: number | bigint;
  /** Sera REST base URL. Default: picked from the account's chain id. */
  seraApi?: string;
  /** "receive_less" (default): gas comes out of the output. "pay_more": gas is added to the input. */
  gasMode?: "receive_less" | "pay_more";
  /** How long a signed intent stays valid, in seconds. Default 300. */
  intentTtlSeconds?: number;
  /** Injected for tests. */
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
}

export interface SwapOptions {
  tokenIn: string;
  tokenOut: string;
  to?: string;
  minAmountOut?: number | bigint;
  tokenInAmount?: number | bigint;
  tokenOutAmount?: number | bigint;
}

export interface SeraSwapResult {
  /** Settlement transaction hash when Sera reports one, otherwise `sera:trade:<id>`. */
  hash: string;
  /** Native gas paid by the wallet: always 0n, Sera's executor submits the transaction. */
  fee: bigint;
  tokenInAmount: bigint;
  tokenOutAmount: bigint;
  /** Gas Sera charged inside the trade, in input-token base units, when the quote reports it. */
  seraGasInInputToken?: bigint;
  /** Sera trade id. */
  tradeId?: string;
}

interface WdkAccountLike {
  getAddress(): Promise<string>;
  signTypedData?: (args: {
    domain: Record<string, unknown>;
    types: Record<string, Array<{ name: string; type: string }>>;
    message: Record<string, unknown>;
  }) => Promise<string>;
  _config?: { provider?: unknown; chainId?: number };
  _provider?: { getNetwork?: () => Promise<{ chainId: bigint | number }> };
}

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isAddress = (a: unknown): a is string =>
  typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a);

export default class SeraProtocolEvm extends SwapProtocol {
  declare protected _config: SeraProtocolConfig;
  private _chain?: Promise<{ chainId: number; api: string; seraAddress: string }>;

  constructor(account: unknown, config: SeraProtocolConfig = {}) {
    super(account as never, config as never);
  }

  private get _acct(): WdkAccountLike {
    return this._account as unknown as WdkAccountLike;
  }

  /** Quotes a swap. Works with a read-only account. */
  async quoteSwap(options: SwapOptions): Promise<Omit<SeraSwapResult, "hash">> {
    const { quote } = await this._quote(options);
    return this._amounts(quote);
  }

  /**
   * Swaps `tokenIn` for `tokenOut` on Sera. Tokens without EIP-2612 permits (USD₮ on
   * Ethereum mainnet, for example) must first be approved to the spender in Sera's
   * `/config` (`vault_address`), using the account's `approve` method.
   */
  async swap(
    options: SwapOptions,
    config: Pick<SeraProtocolConfig, "swapMaxFee"> = {},
  ): Promise<SeraSwapResult> {
    const sign = this._acct.signTypedData;
    if (typeof sign !== "function") {
      throw new AccountRequiredError(
        "The 'swap(options)' method requires the protocol to be initialized with a non read-only account.",
      );
    }
    const { quote, chain } = await this._quote(options);
    const result = this._amounts(quote);

    const swapMaxFee = config.swapMaxFee ?? this._config.swapMaxFee;
    if (swapMaxFee !== undefined && (result.seraGasInInputToken ?? 0n) >= BigInt(swapMaxFee)) {
      throw new Error("Exceeded maximum fee cost for swap operation.");
    }

    const i = quote.route_params;
    const signature = await sign.call(this._acct, {
      domain: {
        name: "Sera",
        version: "1",
        chainId: chain.chainId,
        verifyingContract: chain.seraAddress,
      },
      types: INTENT_TYPES,
      message: {
        taker: i.taker,
        inputToken: i.inputToken,
        outputToken: i.outputToken,
        maxInputAmount: BigInt(i.maxInputAmount),
        minOutputAmount: BigInt(i.minOutputAmount),
        recipient: i.recipient,
        initialDepositAmount: BigInt(i.initialDepositAmount),
        uuid: BigInt(i.uuid),
        deadline: i.deadline,
      },
    });

    const body: Record<string, unknown> = { uuid: quote.uuid, signature };
    if (quote.permit?.eip712) {
      const p = quote.permit.eip712;
      const { EIP712Domain: _drop, ...types } = p.types;
      body.permit_signature = await sign.call(this._acct, {
        domain: p.domain,
        types,
        message: p.message,
      });
      body.permit_deadline = Number(p.message.deadline);
    }

    const res = await this._call<{
      success?: boolean;
      trade_id?: string | number;
      tx_hash?: string;
      transaction_hash?: string;
      error?: string;
    }>(chain.api, "POST", "/swap", body);
    if (!res.success)
      throw new Error(`Sera did not accept the swap: ${res.error ?? "unknown error"}`);
    const tx = res.tx_hash ?? res.transaction_hash;
    const tradeId = res.trade_id == null ? undefined : String(res.trade_id);
    return { ...result, hash: tx ?? `sera:trade:${tradeId ?? quote.uuid}`, tradeId };
  }

  /** The address that must be approved for tokens without EIP-2612 permits. */
  async getSpender(): Promise<string> {
    const chain = await this._getChain();
    const cfg = await this._call<{ vault_address?: string; sera_address: string }>(
      chain.api,
      "GET",
      "/config",
    );
    return cfg.vault_address ?? cfg.sera_address;
  }

  private _amounts(q: SeraQuote): Omit<SeraSwapResult, "hash"> {
    const gas = gasOf(q);
    return {
      fee: 0n,
      tokenInAmount: BigInt(q.route_params.maxInputAmount),
      tokenOutAmount: BigInt(q.route_params.minOutputAmount),
      ...(gas !== undefined ? { seraGasInInputToken: gas } : {}),
    };
  }

  private async _quote(o: SwapOptions) {
    if (!isAddress(o.tokenIn) || !isAddress(o.tokenOut)) {
      throw new Error("tokenIn and tokenOut must be ERC-20 token addresses.");
    }
    const hasIn = o.tokenInAmount !== undefined;
    const hasOut = o.tokenOutAmount !== undefined;
    if (hasIn === hasOut) throw new Error("Set exactly one of tokenInAmount or tokenOutAmount.");
    if (o.to !== undefined && !isAddress(o.to)) throw new Error("to must be an address.");

    const chain = await this._getChain();
    const owner = await this._acct.getAddress();
    const recipient = o.to ?? owner;
    const expiration = Math.floor(Date.now() / 1000) + (this._config.intentTtlSeconds ?? 300);
    const gas_mode = this._config.gasMode ?? "receive_less";
    const ask = (from: bigint) =>
      this._call<SeraQuote>(chain.api, "POST", "/swap/quote", {
        from_token: o.tokenIn,
        to_token: o.tokenOut,
        from_amount: from.toString(),
        owner_address: owner,
        recipient,
        expiration,
        gas_mode,
      });

    let quote: SeraQuote;
    if (hasIn) {
      const amount = BigInt(o.tokenInAmount as bigint);
      if (amount <= 0n) throw new Error("tokenInAmount must be > 0.");
      quote = await ask(amount);
      if (BigInt(quote.route_params.maxInputAmount) > amount && gas_mode === "receive_less") {
        throw new Error("Sera quote spends more than tokenInAmount; refusing to sign.");
      }
    } else {
      quote = await exactOutput(ask, BigInt(o.tokenOutAmount as bigint));
    }

    // Never sign an intent the API changed.
    const i = quote.route_params;
    if (
      !eq(i.taker, owner) ||
      !eq(i.recipient, recipient) ||
      !eq(i.inputToken, o.tokenIn) ||
      !eq(i.outputToken, o.tokenOut) ||
      BigInt(i.minOutputAmount) <= 0n
    ) {
      throw new Error("Sera quote does not match the requested swap; refusing to sign.");
    }
    if (o.minAmountOut !== undefined && BigInt(i.minOutputAmount) < BigInt(o.minAmountOut)) {
      throw new SwapError("Sera quote is below the minimum output amount.", {
        reason: SwapErrorReason.COULD_NOT_MET_THRESHOLD,
      });
    }
    return { quote, chain };
  }

  private _getChain() {
    this._chain ??= (async () => {
      let chainId = this._acct._config?.chainId;
      if (chainId == null && this._acct._provider?.getNetwork) {
        chainId = Number((await this._acct._provider.getNetwork()).chainId);
      }
      const api =
        this._config.seraApi ?? (chainId != null ? SERA_API_BY_CHAIN[chainId] : undefined);
      if (!api) throw new Error("Set seraApi: no Sera API is known for this account's chain.");
      const cfg = await this._call<{ chain_id: number; sera_address: string }>(
        api,
        "GET",
        "/config",
      );
      if (chainId != null && cfg.chain_id !== chainId) {
        throw new Error("The Sera API is on a different chain than the account.");
      }
      return { chainId: cfg.chain_id, api, seraAddress: cfg.sera_address };
    })().catch((e) => {
      this._chain = undefined;
      throw e;
    });
    return this._chain;
  }

  private async _call<T>(base: string, method: string, path: string, body?: unknown): Promise<T> {
    const f = this._config.fetch ?? fetch;
    const res = await f(`${base.replace(/\/$/, "")}${path}`, {
      method,
      headers: {
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    let json: any = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { detail: text };
    }
    if (!res.ok) {
      const d = json?.detail;
      const msg = d && typeof d === "object" ? (d.message ?? d.error) : d;
      throw new Error(`Sera ${path} failed (${res.status}): ${msg ?? res.statusText}`);
    }
    return json as T;
  }
}

/** Gas Sera charges inside the trade, in input-token base units, when reported as an integer. */
function gasOf(q: SeraQuote): bigint | undefined {
  const raw = (v: unknown) =>
    v != null && /^\d+$/.test(String(v)) ? BigInt(String(v)) : undefined;
  return raw(q.quote_breakdown?.gas_cost_input_token) ?? raw(q.fee_breakdown?.gas_cost_raw);
}

/**
 * Finds an input amount whose signed minOutputAmount covers `target`, within 0.5%,
 * on top of Sera's exact-input quote (same search as sera-x402-fx).
 */
async function exactOutput(
  ask: (from: bigint) => Promise<SeraQuote>,
  target: bigint,
): Promise<SeraQuote> {
  if (target <= 0n) throw new Error("tokenOutAmount must be > 0.");
  const tol = 50n;
  let input = target;
  let best: SeraQuote | undefined;
  for (let k = 0; k < 5; k++) {
    const q = await ask(input);
    const out = BigInt(q.route_params.minOutputAmount);
    if (out >= target) {
      best = q;
      if (out * 10_000n <= target * (10_000n + tol)) break;
    }
    if (out === 0n) {
      input *= 10n;
      continue;
    }
    const next = (input * target * (20_000n + tol) + out * 20_000n - 1n) / (out * 20_000n);
    input = next === input ? input + 1n : next;
  }
  if (!best) throw new Error("Could not find an input amount that covers tokenOutAmount.");
  return best;
}
