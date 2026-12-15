/**
 * The `fx` facilitator: /verify and /settle for scheme "fx", method "sera-intent".
 * Implements x402/fx/scheme_fx_evm.md §1.5 and §1.6.
 *
 * It holds no private key. Sera's relayer pays gas and settles; every field
 * that matters (recipient, output token, output floor, input cap, wallet pull,
 * uuid, deadline) is in the payer's signature and enforced by SeraSOR on-chain.
 */
import { verifyTypedData } from "viem";
import type { Chain } from "./chain.js";
import type { Screen } from "./screening.js";
import { mapSeraError, type SeraClient, type SeraConfig, type SeraSwapResult } from "./sera.js";
import { MemoryStore, type SettledStore } from "./store.js";
import {
  ATM_SERA_INTENT,
  chainIdOf,
  eqAddr,
  type FacilitatorRequest,
  type FxPayload,
  FxPayloadSchema,
  INTENT_TYPES,
  intentMessage,
  SCHEME,
  type SettleResponse,
  seraDomain,
  type VerifyResponse,
} from "./types.js";

/** Shown wherever settlement is reported (Sera.cx Settlement Licence §2). */
export const SETTLEMENT_LABEL = "Settlement by Sera.cx";

const ERC6492_MAGIC = "6492".repeat(16);

export interface NetworkBackend {
  network: string; // CAIP-2, e.g. eip155:11155111
  sera: SeraClient;
  chain?: Chain;
  /** Sanctions screening of payer and payTo. Required on mainnet by main.ts. */
  screen?: Screen;
}

export interface FacilitatorOptions {
  networks: NetworkBackend[];
  now?: () => number; // unix seconds
  clockSkewSeconds?: number;
  /** Final settle results. Default in memory; use sqliteStore() in production. */
  store?: SettledStore;
}

type Check =
  | { ok: true; payer: string; fx: FxPayload; backend: NetworkBackend }
  | { ok: false; reason: string; payer?: string };

export class FxFacilitator {
  private readonly backends = new Map<string, NetworkBackend>();
  /** uuid → settle result (idempotency). Sera enforces single-use on-chain too. */
  private readonly inflight = new Map<string, Promise<SettleResponse>>();
  private readonly store: SettledStore;

  constructor(private readonly opts: FacilitatorOptions) {
    for (const b of opts.networks) this.backends.set(b.network, b);
    this.store = opts.store ?? new MemoryStore();
  }

  private now() {
    return this.opts.now?.() ?? Math.floor(Date.now() / 1000);
  }

  supported() {
    return {
      kinds: [...this.backends.keys()].map((network) => ({
        x402Version: 2,
        scheme: SCHEME,
        network,
        extra: {
          assetTransferMethod: ATM_SERA_INTENT,
          settlement: SETTLEMENT_LABEL,
          seraApi: this.backends.get(network)!.sera.baseUrl,
        },
      })),
      extensions: [],
      signers: {},
    };
  }

  private async check(req: FacilitatorRequest, opts: { forSettle: boolean }): Promise<Check> {
    const r = req.paymentRequirements;
    const a = req.paymentPayload.accepted;
    if (r.scheme !== SCHEME) return { ok: false, reason: "unsupported_scheme" };
    const backend = this.backends.get(r.network);
    const chainId = chainIdOf(r.network);
    if (!backend || chainId == null) return { ok: false, reason: "invalid_network" };
    const atm = r.extra?.assetTransferMethod ?? ATM_SERA_INTENT;
    if (atm !== ATM_SERA_INTENT) return { ok: false, reason: "unsupported_scheme" };
    // Never let a 402 point us at an arbitrary URL.
    if (
      r.extra?.seraApi &&
      r.extra.seraApi.replace(/\/$/, "") !== backend.sera.baseUrl.replace(/\/$/, "")
    ) {
      return { ok: false, reason: "invalid_payment_requirements" };
    }
    if (
      a.scheme !== r.scheme ||
      a.network !== r.network ||
      !eqAddr(a.asset, r.asset) ||
      !eqAddr(a.payTo, r.payTo) ||
      a.amount !== r.amount
    ) {
      return { ok: false, reason: "invalid_payment_requirements" };
    }

    const parsed = FxPayloadSchema.safeParse(req.paymentPayload.payload);
    if (!parsed.success) return { ok: false, reason: "invalid_payload" };
    const fx = parsed.data;
    const i = fx.intent;
    const payer = i.taker;

    if (!eqAddr(i.outputToken, r.asset))
      return { ok: false, reason: "invalid_fx_evm_asset_mismatch", payer };
    if (!eqAddr(i.recipient, r.payTo))
      return { ok: false, reason: "invalid_fx_evm_recipient_mismatch", payer };
    if (BigInt(i.minOutputAmount) < BigInt(r.amount)) {
      return { ok: false, reason: "invalid_fx_evm_output_below_amount", payer };
    }
    if (eqAddr(i.inputToken, r.asset))
      return { ok: false, reason: "invalid_fx_evm_same_asset", payer };
    const accepted = r.extra?.acceptedAssets;
    if (accepted && !accepted.some((t) => eqAddr(t, i.inputToken))) {
      return { ok: false, reason: "invalid_fx_evm_input_not_accepted", payer };
    }
    if (BigInt(i.initialDepositAmount) > BigInt(i.maxInputAmount))
      return { ok: false, reason: "invalid_payload", payer };

    const now = this.now();
    const skew = this.opts.clockSkewSeconds ?? 30;
    if (i.deadline <= now) return { ok: false, reason: "invalid_fx_evm_deadline", payer };
    // The upper bound only matters before the resource runs; at settle the
    // deadline already passed this check at verify time.
    if (!opts.forSettle && i.deadline > now + r.maxTimeoutSeconds + skew) {
      return { ok: false, reason: "invalid_fx_evm_deadline", payer };
    }

    let cfg: SeraConfig;
    try {
      cfg = await backend.sera.getConfig();
    } catch {
      return { ok: false, reason: "unexpected_verify_error", payer };
    }
    if (cfg.chain_id !== chainId) return { ok: false, reason: "invalid_network", payer };
    if (r.extra?.sera && !eqAddr(r.extra.sera, cfg.sera_address)) {
      return { ok: false, reason: "invalid_payment_requirements", payer };
    }

    if (backend.screen) {
      try {
        if (await backend.screen([payer, r.payTo]))
          return { ok: false, reason: "fx_address_blocked", payer };
      } catch {
        return { ok: false, reason: "unexpected_verify_error", payer };
      }
    }

    // Below the venue's minimum the swap can never settle (scheme_fx.md "Payment size").
    try {
      if (BigInt(i.maxInputAmount) < (await backend.sera.minTradeRaw(i.inputToken))) {
        return { ok: false, reason: "fx_amount_below_minimum", payer };
      }
    } catch {
      return { ok: false, reason: "unexpected_verify_error", payer };
    }

    // Sera checks ECDSA and EIP-1271 only. An EIP-6492 signature (wallet not yet
    // deployed) would pass viem's check here and then fail at Sera.
    if (fx.signature.toLowerCase().endsWith(ERC6492_MAGIC)) {
      return { ok: false, reason: "invalid_fx_evm_undeployed_wallet", payer };
    }

    const typed = {
      domain: seraDomain(chainId, cfg.sera_address as `0x${string}`),
      types: INTENT_TYPES,
      primaryType: "Intent" as const,
      message: intentMessage(i),
      signature: fx.signature as `0x${string}`,
    };
    let sigOk = false;
    try {
      sigOk = backend.chain
        ? await backend.chain.client.verifyTypedData({ address: payer as `0x${string}`, ...typed })
        : await verifyTypedData({ address: payer as `0x${string}`, ...typed });
    } catch {
      sigOk = false;
    }
    if (!sigOk) return { ok: false, reason: "invalid_fx_evm_signature", payer };

    if (backend.chain) {
      try {
        const need = BigInt(i.initialDepositAmount);
        if (need > 0n) {
          if ((await backend.chain.walletBalance(i.inputToken, payer)) < need) {
            return { ok: false, reason: "insufficient_funds", payer };
          }
        } else if (cfg.vault_address) {
          const bal = await backend.chain.vaultBalance(cfg.vault_address, i.inputToken, payer);
          if (bal < BigInt(i.maxInputAmount))
            return { ok: false, reason: "insufficient_funds", payer };
        }
      } catch {
        return { ok: false, reason: "unexpected_verify_error", payer };
      }
    }

    const key = `${r.network}:${i.uuid}`;
    if (!opts.forSettle && (this.inflight.has(key) || this.store.get(key))) {
      return { ok: false, reason: "invalid_transaction_state", payer };
    }
    return { ok: true, payer, fx, backend };
  }

  async verify(req: FacilitatorRequest): Promise<VerifyResponse> {
    const c = await this.check(req, { forSettle: false });
    return c.ok
      ? { isValid: true, payer: c.payer }
      : { isValid: false, invalidReason: c.reason, payer: c.payer };
  }

  async settle(req: FacilitatorRequest): Promise<SettleResponse> {
    const r = req.paymentRequirements;
    const c = await this.check(req, { forSettle: true });
    if (!c.ok)
      return {
        success: false,
        errorReason: c.reason,
        payer: c.payer,
        transaction: "",
        network: r.network,
      };
    // Only payloads with a valid signature reach here, so nobody can poison the
    // cache for someone else's intent. A retried settle returns the first result.
    const key = `${r.network}:${c.fx.intent.uuid}`;
    const done = this.store.get(key);
    if (done) return done;
    const prior = this.inflight.get(key);
    if (prior) return prior;
    const p = this.submit(r, c).catch(
      (): SettleResponse => ({
        success: false,
        errorReason: "unexpected_settle_error",
        payer: c.payer,
        transaction: "",
        network: r.network,
      }),
    );
    this.inflight.set(key, p);
    // Transient errors may be retried; every other outcome is final for this intent.
    p.then((res) => {
      if (!res.errorReason?.startsWith("unexpected_")) this.store.put(key, res);
      this.inflight.delete(key);
    });
    return p;
  }

  private async submit(
    r: FacilitatorRequest["paymentRequirements"],
    c: Extract<Check, { ok: true }>,
  ): Promise<SettleResponse> {
    const { fx, payer, backend } = c;
    const i = fx.intent;
    const fxInfo = { inputAsset: i.inputToken, inputAmount: i.maxInputAmount };

    let res: SeraSwapResult;
    try {
      res = await backend.sera.swap({
        uuid: fx.quoteId,
        signature: fx.signature,
        ...(fx.permit
          ? { permit_signature: fx.permit.signature, permit_deadline: fx.permit.deadline }
          : {}),
      });
    } catch (e) {
      return {
        success: false,
        errorReason: mapSeraError(e),
        payer,
        transaction: "",
        network: r.network,
      };
    }
    if (!res.success) {
      return {
        success: false,
        errorReason: "unexpected_settle_error",
        payer,
        transaction: "",
        network: r.network,
      };
    }

    // Sera accepting the signed intent is settlement: Sera executes it on-chain
    // within the signed bounds. A tx hash is reported when Sera returns one;
    // otherwise the trade id stands in for it.
    const hash = res.tx_hash ?? res.transaction_hash;
    const isHash = typeof hash === "string" && /^0x[0-9a-fA-F]{64}$/.test(hash);
    const tx = isHash ? hash : `sera:trade:${res.trade_id ?? fx.quoteId}`;

    let delivered: bigint | undefined;
    if (backend.chain && isHash) {
      const got = await backend.chain.deliveredTo(tx, r.asset, r.payTo).catch(() => null);
      if (got == null || got < BigInt(r.amount)) {
        return {
          success: false,
          errorReason: "fx_delivery_unconfirmed",
          payer,
          transaction: tx,
          network: r.network,
        };
      }
      delivered = got;
    }
    const outputAmount = (delivered ?? BigInt(i.minOutputAmount)).toString();
    return {
      success: true,
      payer,
      transaction: tx,
      network: r.network,
      amount: outputAmount,
      extra: {
        fx: { ...fxInfo, outputAmount, tradeId: res.trade_id, settlement: SETTLEMENT_LABEL },
      },
    };
  }
}
