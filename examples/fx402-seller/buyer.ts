/** Pays the seller in INPUT_TOKEN. TESTNET ONLY. */
import { createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { createFxPayment } from "../../x402-fx-facilitator/src/client.js";
import { SeraClient } from "../../x402-fx-facilitator/src/sera.js";

const url = process.env.SELLER_URL ?? "http://127.0.0.1:8404/report";
const key = process.env.PAYER_PRIVATE_KEY as `0x${string}`;
const input = process.env.INPUT_TOKEN as string;
if (!key || !input) throw new Error("set PAYER_PRIVATE_KEY and INPUT_TOKEN");

const first = await fetch(url);
if (first.status !== 402) throw new Error(`expected 402, got ${first.status}`);
const pr = JSON.parse(
  Buffer.from(first.headers.get("payment-required") ?? "", "base64").toString(),
);
const req = pr.accepts.find((a: { scheme: string }) => a.scheme === "fx");

const wallet = createWalletClient({
  account: privateKeyToAccount(key),
  chain: sepolia,
  transport: http(process.env.RPC_URL_11155111),
});
const payment = await createFxPayment({
  requirements: req,
  inputToken: input,
  wallet,
  sera: new SeraClient(req.extra.seraApi),
  resource: pr.resource,
});
const paid = await fetch(url, {
  headers: { "PAYMENT-SIGNATURE": Buffer.from(JSON.stringify(payment)).toString("base64") },
});
console.log(paid.status, await paid.json());
const pres = paid.headers.get("payment-response");
if (pres) console.log("settlement:", JSON.parse(Buffer.from(pres, "base64").toString()));
