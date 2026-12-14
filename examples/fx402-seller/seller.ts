import { serve } from "@hono/node-server";
import { sellerApp } from "./app.js";

const env = (k: string, d?: string) => {
  const v = process.env[k] ?? d;
  if (!v) throw new Error(`missing ${k}`);
  return v;
};

const app = sellerApp({
  network: env("NETWORK", "eip155:11155111"),
  asset: env("ASSET"),
  price: env("PRICE", "2000000"),
  payTo: env("PAY_TO"),
  facilitatorUrl: env("FACILITATOR_URL", "http://127.0.0.1:8403"),
  seraApi: env("SERA_API", "https://api-testnet.sera.cx/api/v1"),
  settleFirst: process.env.SETTLE_FIRST === "true",
});
serve({ fetch: app.fetch, port: Number(env("PORT", "8404")), hostname: "127.0.0.1" });
console.log("seller on http://127.0.0.1:8404/report");
