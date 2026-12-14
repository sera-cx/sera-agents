/**
 * Boot. Env:
 *   FX_NETWORKS        comma list, default "eip155:11155111" (Sepolia). Mainnet "eip155:1"
 *                      also needs FX_MAINNET_ACK=true.
 *   SERA_API_<chainId> override Sera API base per chain (defaults below)
 *   RPC_URL_<chainId>  optional RPC; enables EIP-1271, balance and delivery checks
 *   SERA_API_KEY       optional "key:secret", used only to look up settlement tx hashes
 *   FX_SETTLE_TOKEN    optional bearer required on POST /settle
 *   FX_QUOTE_TOKEN     optional bearer required on POST /fx/quote
 *   FX_QUOTE_PER_MINUTE per-IP limit on /fx/quote, default 30
 *   FX_TRUST_PROXY     "true" to take the client IP from X-Forwarded-For
 *   FX_STATE_DB        SQLite path for settle results (required on mainnet)
 *   FX_DENYLIST_FILE   optional file of blocked addresses (whitespace-separated)
 *   Mainnet always screens payer and payTo with the Chainalysis Sanctions Oracle (needs RPC_URL_1).
 *   HOST, PORT         default 127.0.0.1:8403
 */

import { readFileSync } from "node:fs";
import { serve } from "@hono/node-server";
import { buildApp } from "./app.js";
import { makeChain } from "./chain.js";
import { FxFacilitator, type NetworkBackend } from "./facilitator.js";
import { allOf, chainalysisOracle, denylist, type Screen } from "./screening.js";
import { SeraClient } from "./sera.js";
import { sqliteStore } from "./store.js";

const DEFAULT_API: Record<string, string> = {
  "1": "https://api.sera.cx/api/v1",
  "11155111": "https://api-testnet.sera.cx/api/v1",
};

const networks = (process.env.FX_NETWORKS ?? "eip155:11155111")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
if (networks.includes("eip155:1") && process.env.FX_MAINNET_ACK !== "true") {
  console.error("Refusing to start on mainnet without FX_MAINNET_ACK=true");
  process.exit(1);
}

const denyFile = process.env.FX_DENYLIST_FILE;
const backends: NetworkBackend[] = networks.map((network) => {
  const id = network.split(":")[1] ?? "";
  const api = process.env[`SERA_API_${id}`] ?? DEFAULT_API[id];
  if (!api)
    throw new Error(`No Sera API for ${network}. Sera runs on eip155:1 and eip155:11155111.`);
  const rpc = process.env[`RPC_URL_${id}`];
  const chain = rpc ? makeChain(rpc) : undefined;
  const screens: Screen[] = [];
  if (denyFile) screens.push(denylist(readFileSync(denyFile, "utf8").split(/\s+/)));
  if (id === "1") {
    if (!chain)
      throw new Error("Mainnet needs RPC_URL_1 for sanctions screening and delivery checks");
    screens.push(chainalysisOracle(chain.client));
  }
  return {
    network,
    sera: new SeraClient(api, { apiKey: process.env.SERA_API_KEY }),
    chain,
    screen: screens.length ? allOf(...screens) : undefined,
  };
});

const stateDb = process.env.FX_STATE_DB;
if (networks.includes("eip155:1") && !stateDb) {
  console.error("Mainnet needs FX_STATE_DB so settle results survive restarts");
  process.exit(1);
}
const fac = new FxFacilitator({
  networks: backends,
  store: stateDb ? await sqliteStore(stateDb) : undefined,
});
const app = buildApp(fac, backends, {
  bearer: process.env.FX_SETTLE_TOKEN,
  quoteBearer: process.env.FX_QUOTE_TOKEN,
  quotePerMinute: process.env.FX_QUOTE_PER_MINUTE ? Number(process.env.FX_QUOTE_PER_MINUTE) : 30,
  trustProxy: process.env.FX_TRUST_PROXY === "true",
});
const port = Number(process.env.PORT ?? 8403);
const hostname = process.env.HOST ?? "127.0.0.1";
serve({ fetch: app.fetch, port, hostname });
console.log(`Sera FX402 facilitator on http://${hostname}:${port} for ${networks.join(", ")}`);
