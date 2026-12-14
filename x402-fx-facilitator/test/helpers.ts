import { createWalletClient, http } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { type FetchLike, SeraClient } from "../src/sera.js";
import {
  INTENT_TYPES,
  type Intent,
  intentMessage,
  type PaymentRequirements,
  seraDomain,
} from "../src/types.js";

export const NOW = 1_800_000_000;
export const NETWORK = "eip155:11155111";
export const SERA = "0x83475A1bD98a8DC2DCd507A747e4DC85da241D6e";
export const VAULT = "0x3c7945840bAE0d7e7f3824Ebccef1962629250F0";
export const USDC = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";
export const EURC = "0x08210F9170F89Ab7658F0B5E3fF39b0E03C594D4";
export const MYRT = "0x00000000000000000000000000000000000000a1";
export const SELLER = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
export const API = "https://api-testnet.sera.cx/api/v1";

export const payerAccount = privateKeyToAccount(generatePrivateKey());
export const otherAccount = privateKeyToAccount(generatePrivateKey());
export const wallet = createWalletClient({
  account: payerAccount,
  chain: sepolia,
  transport: http("http://127.0.0.1:1"),
});

export function requirements(over: Partial<PaymentRequirements> = {}): PaymentRequirements {
  return {
    scheme: "fx",
    network: NETWORK,
    amount: "10000000", // 10 EURC
    asset: EURC,
    payTo: SELLER,
    maxTimeoutSeconds: 120,
    extra: { assetTransferMethod: "sera-intent", seraApi: API, sera: SERA },
    ...over,
  };
}

/** EURC per USDC = 0.9 (1 USDC buys 0.9 EURC), 6 decimals both. */
export const RATE_NUM = 9n;
export const RATE_DEN = 10n;

export function intent(over: Partial<Intent> = {}): Intent {
  return {
    taker: payerAccount.address,
    inputToken: USDC,
    outputToken: EURC,
    maxInputAmount: "11150000",
    minOutputAmount: "10035000",
    recipient: SELLER,
    initialDepositAmount: "11150000",
    uuid: "123456789",
    deadline: NOW + 100,
    ...over,
  };
}

export async function sign(i: Intent, account = payerAccount, verifyingContract = SERA) {
  return account.signTypedData({
    domain: seraDomain(11155111, verifyingContract as `0x${string}`),
    types: INTENT_TYPES,
    primaryType: "Intent",
    message: intentMessage(i),
  });
}

export async function request(
  opts: { req?: PaymentRequirements; intent?: Intent; signature?: string } = {},
) {
  const req = opts.req ?? requirements();
  const i = opts.intent ?? intent();
  const signature = opts.signature ?? (await sign(i));
  return {
    x402Version: 2 as const,
    paymentPayload: {
      x402Version: 2 as const,
      accepted: req,
      payload: { quoteId: "q-1", intent: i, signature },
    },
    paymentRequirements: req,
  };
}

/** Fake Sera API. Records calls. */
export function fakeSera(
  handlers: { swap?: (body: any) => Response; gasRaw?: bigint; usdcMin?: string } = {},
) {
  const calls: Array<{ path: string; body: any }> = [];
  let n = 0;
  const f: FetchLike = async (url, init) => {
    const path = url.replace(API, "");
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, body });
    if (path === "/config") {
      return Response.json({ chain_id: 11155111, sera_address: SERA, vault_address: VAULT });
    }
    if (path === "/tokens") {
      return Response.json({
        tokens: [
          {
            symbol: "USDC",
            address: USDC,
            decimals: 6,
            min_trade_amount_raw: handlers.usdcMin ?? "1000000",
          },
          { symbol: "EURC", address: EURC, decimals: 6, min_trade_amount_raw: "1000000" },
        ],
      });
    }
    if (path === "/swap/quote") {
      const from = BigInt(body.from_amount);
      // Gas charged on input ("pay_more"): 0.05 USDC
      const out = ((from - 50_000n) * RATE_NUM) / RATE_DEN;
      n++;
      return Response.json({
        uuid: `q-${n}`,
        route_params: {
          taker: body.owner_address,
          inputToken: body.from_token,
          outputToken: body.to_token,
          maxInputAmount: from.toString(),
          minOutputAmount: (out > 0n ? out : 0n).toString(),
          recipient: body.recipient,
          initialDepositAmount: from.toString(),
          uuid: String(1000 + n),
          deadline: body.expiration,
        },
        permit: null,
        // Shape of Sera's live Sepolia quote (2026-12): fee_breakdown is in
        // decimal units, quote_breakdown carries the atomic gas amount.
        fee_breakdown: {
          gas_cost_from_token: (Number(handlers.gasRaw ?? 50_000n) / 1e6).toFixed(2),
          gas_cost_usd: "0.05",
        },
        quote_breakdown: {
          gas_mode: body.gas_mode,
          gas_cost_input_token: String(handlers.gasRaw ?? 50_000n),
          gas_cost_usd: "0.05",
        },
        expires_at: body.expiration,
      });
    }
    if (path === "/swap") {
      return (
        handlers.swap?.(body) ??
        Response.json({ success: true, trade_id: "t-1", tx_hash: `0x${"ab".repeat(32)}` })
      );
    }
    return new Response("not found", { status: 404 });
  };
  return { sera: new SeraClient(API, { fetch: f }), calls };
}
