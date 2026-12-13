/**
 * End-to-end on Ethereum Sepolia against the real Sera testnet API.
 * Moves real testnet tokens. Never point this at mainnet.
 *
 *   PAYER_PRIVATE_KEY=0x...      funded Sepolia wallet holding INPUT_TOKEN
 *   INPUT_TOKEN=0x...            what the payer pays with (e.g. Sera's Sepolia USDC)
 *   OUTPUT_TOKEN=0x...           what the seller wants (e.g. Sera's Sepolia EURC)
 *   PAY_TO=0x...                 seller address
 *   AMOUNT=1000000               seller receives this many atomic units
 *   RPC_URL_11155111=https://... optional, enables on-chain delivery check
 *
 *   npm run e2e:sepolia
 */
import { createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { makeChain } from "../src/chain.js";
import { createFxPayment } from "../src/client.js";
import { FxFacilitator } from "../src/facilitator.js";
import { SeraClient } from "../src/sera.js";
import type { PaymentRequirements } from "../src/types.js";

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`missing ${k}`);
  return v;
};

const API = process.env.SERA_API_11155111 ?? "https://api-testnet.sera.cx/api/v1";
const rpc = process.env.RPC_URL_11155111;
const sera = new SeraClient(API, { apiKey: process.env.SERA_API_KEY });
const cfg = await sera.getConfig();
if (cfg.chain_id !== 11155111)
  throw new Error(`Sera API at ${API} is chain ${cfg.chain_id}, not Sepolia`);

const account = privateKeyToAccount(env("PAYER_PRIVATE_KEY") as `0x${string}`);
const wallet = createWalletClient({ account, chain: sepolia, transport: http(rpc) });

const requirements: PaymentRequirements = {
  scheme: "fx",
  network: "eip155:11155111",
  amount: env("AMOUNT"),
  asset: env("OUTPUT_TOKEN"),
  payTo: env("PAY_TO"),
  maxTimeoutSeconds: 180,
  extra: { assetTransferMethod: "sera-intent", seraApi: API, sera: cfg.sera_address },
};

const fac = new FxFacilitator({
  networks: [{ network: "eip155:11155111", sera, chain: rpc ? makeChain(rpc) : undefined }],
});

console.log("1. quoting + signing as", account.address);
const payment = await createFxPayment({
  requirements,
  inputToken: env("INPUT_TOKEN"),
  wallet,
  sera,
});
console.log(
  "   pays up to",
  payment.payload.intent.maxInputAmount,
  "of",
  payment.payload.intent.inputToken,
);
console.log(
  "   seller gets at least",
  payment.payload.intent.minOutputAmount,
  "of",
  requirements.asset,
);

const req = { x402Version: 2 as const, paymentPayload: payment, paymentRequirements: requirements };
console.log("2. verify:", await fac.verify(req));
console.log("3. settle:", await fac.settle(req));
