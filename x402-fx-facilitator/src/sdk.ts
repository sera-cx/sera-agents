/**
 * Adapters for the official x402 TypeScript SDK (@x402/core v2).
 *
 *   client:      new x402Client().register("eip155:11155111", new FxEvmClientScheme({...}))
 *   server:      resourceServer.register("eip155:11155111", new FxEvmServerScheme({...}))
 *   facilitator: facilitator.register("eip155:11155111", new FxEvmFacilitatorScheme(fac))
 *
 * Types only are imported from @x402/core, so this file adds no runtime dependency.
 */
import type {
  AssetAmount,
  Network,
  PaymentFlowConfig,
  PaymentPayload,
  PaymentPayloadResult,
  PaymentRequirements,
  Price,
  SchemeNetworkClient,
  SchemeNetworkFacilitator,
  SchemeNetworkServer,
  SettleResponse,
  VerifyResponse,
} from "@x402/core/types";
import type { Account, WalletClient } from "viem";
import { createFxPayment } from "./client.js";
import type { FxFacilitator } from "./facilitator.js";
import type { SeraClient } from "./sera.js";
import { ATM_SERA_INTENT, eqAddr, PaymentRequirementsSchema, SCHEME } from "./types.js";

/** Payer side: builds a signed `fx` payment from a 402 entry. */
export class FxEvmClientScheme implements SchemeNetworkClient {
  readonly scheme = SCHEME;
  constructor(
    private readonly opts: {
      wallet: WalletClient & { account: Account };
      sera: SeraClient;
      /** Tokens the payer is willing to pay with, in order of preference. */
      payWith: string[];
    },
  ) {}

  async createPaymentPayload(
    x402Version: number,
    paymentRequirements: PaymentRequirements,
  ): Promise<PaymentPayloadResult> {
    const r = PaymentRequirementsSchema.parse(paymentRequirements);
    const accepted = r.extra?.acceptedAssets;
    const input = this.opts.payWith.find(
      (t) => !eqAddr(t, r.asset) && (!accepted || accepted.some((a) => eqAddr(a, t))),
    );
    if (!input) throw new Error("fx: none of payWith is accepted for this payment");
    const p = await createFxPayment({
      requirements: r,
      inputToken: input,
      wallet: this.opts.wallet,
      sera: this.opts.sera,
    });
    return { x402Version, payload: p.payload as unknown as Record<string, unknown> };
  }
}

/** Seller side: prices in the seller's own token; Sera does the conversion. */
export class FxEvmServerScheme implements SchemeNetworkServer {
  readonly scheme = SCHEME;
  readonly defaultAssetTransferMethod = ATM_SERA_INTENT;
  // `upfront` is for handlers that may outlive the quote (scheme_fx.md "Payment Flow").
  readonly paymentFlows = {
    [ATM_SERA_INTENT]: { supported: ["authorization", "upfront"], default: "authorization" },
  } as const satisfies Record<string, PaymentFlowConfig>;

  constructor(
    private readonly opts: {
      /** Token the seller wants when a price is given as a plain number or "$x". */
      defaultAsset: { address: string; decimals: number };
      acceptedAssets?: string[];
      quoteUrl?: string;
      paymentFlow?: "authorization" | "upfront";
    },
  ) {}

  getAssetDecimals(asset: string): number | undefined {
    return eqAddr(asset, this.opts.defaultAsset.address)
      ? this.opts.defaultAsset.decimals
      : undefined;
  }

  async parsePrice(price: Price, network: Network): Promise<AssetAmount> {
    if (typeof price === "object" && price !== null && "amount" in price) {
      if (!price.asset) throw new Error(`fx: asset is required on ${network}`);
      return { amount: price.amount, asset: price.asset, extra: price.extra ?? {} };
    }
    const n = String(price).replace(/^\$/, "").trim();
    if (!/^\d+(\.\d+)?$/.test(n)) throw new Error(`fx: cannot parse price ${String(price)}`);
    const [whole, frac = ""] = n.split(".");
    const d = this.opts.defaultAsset.decimals;
    const amount = (
      BigInt(whole) * 10n ** BigInt(d) +
      BigInt((frac + "0".repeat(d)).slice(0, d) || "0")
    ).toString();
    return { amount, asset: this.opts.defaultAsset.address, extra: {} };
  }

  async enhancePaymentRequirements(
    paymentRequirements: PaymentRequirements,
    supportedKind: { extra?: Record<string, unknown> },
  ): Promise<PaymentRequirements> {
    return {
      ...paymentRequirements,
      extra: {
        ...paymentRequirements.extra,
        assetTransferMethod: ATM_SERA_INTENT,
        ...(supportedKind.extra?.seraApi ? { seraApi: supportedKind.extra.seraApi } : {}),
        ...(this.opts.acceptedAssets ? { acceptedAssets: this.opts.acceptedAssets } : {}),
        ...(this.opts.quoteUrl ? { quoteUrl: this.opts.quoteUrl } : {}),
        ...(this.opts.paymentFlow && this.opts.paymentFlow !== "authorization"
          ? { paymentFlow: this.opts.paymentFlow }
          : {}),
      },
    };
  }
}

/** Facilitator side: plugs FxFacilitator into an @x402/core facilitator. */
export class FxEvmFacilitatorScheme implements SchemeNetworkFacilitator {
  readonly scheme = SCHEME;
  readonly caipFamily = "eip155:*";
  constructor(private readonly fac: FxFacilitator) {}

  getExtra(network: Network): Record<string, unknown> | undefined {
    return this.fac.supported().kinds.find((k) => k.network === network)?.extra;
  }

  getSigners(): string[] {
    return []; // keyless: Sera's relayer submits the transaction
  }

  private req(payload: PaymentPayload, requirements: PaymentRequirements) {
    return {
      x402Version: 2 as const,
      paymentPayload: payload as never,
      paymentRequirements: requirements as never,
    };
  }

  async verify(
    payload: PaymentPayload,
    requirements: PaymentRequirements,
  ): Promise<VerifyResponse> {
    return this.fac.verify(this.req(payload, requirements));
  }

  async settle(
    payload: PaymentPayload,
    requirements: PaymentRequirements,
  ): Promise<SettleResponse> {
    const r = await this.fac.settle(this.req(payload, requirements));
    return r as SettleResponse;
  }
}
