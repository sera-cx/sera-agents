/**
 * mcp.sera.cx entry point.
 *
 * Env:
 *   PRIVY_APP_ID                     required; tokens must be issued for this app
 *   MCP_RESOURCE_URL                 public URL of /mcp (default https://mcp.sera.cx/mcp)
 *   MCP_AUTH_SERVERS                 comma-separated OAuth issuers (default https://auth.sera.cx)
 *   MCP_MODE                         full (default) or directory
 *   SERA_API_URL                     default https://api.sera.cx/api/v1
 *   SERA_API_KEY, SERA_API_SECRET    for balances and history
 *   SERA_APPROVE_URL, SERA_PAY_URL   app links (defaults https://app.sera.cx/approve, https://pay.sera.cx)
 *   STRONG_CONFIRM_ABOVE_MYR         default 5000
 *   PRIVY_APP_SECRET, SERA_SIGNER_KEY  enable the executor for tier 1 payments
 *   DEV_ACCOUNTS_FILE                JSON seed for the in-memory store (development only)
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PrivyClient } from "@privy-io/node";
import { makeVerifier } from "./auth.js";
import type { Deps } from "./deps.js";
import { releaseDue } from "./executor.js";
import { MemoryStore } from "./memory-store.js";
import { PrivySeraExecutor } from "./privy-executor.js";
import { SeraClient } from "./sera.js";
import { createHttpServer } from "./server.js";

function need(name: string) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required`);
  return v;
}

const privyAppId = need("PRIVY_APP_ID");
const auth = {
  privyAppId,
  resourceUrl: process.env.MCP_RESOURCE_URL ?? "https://mcp.sera.cx/mcp",
  authorizationServers: (process.env.MCP_AUTH_SERVERS ?? "https://auth.sera.cx")
    .split(",")
    .map((s) => s.trim()),
};
const mode = process.env.MCP_MODE === "directory" ? "directory" : "full";
const sera = new SeraClient(
  process.env.SERA_API_URL ?? "https://api.sera.cx/api/v1",
  process.env.SERA_API_KEY && process.env.SERA_API_SECRET
    ? { key: process.env.SERA_API_KEY, secret: process.env.SERA_API_SECRET }
    : undefined,
);

// Postgres-backed store is the next step. The in-memory store loses queued
// payments on restart, so it is for development only.
if (process.env.NODE_ENV === "production")
  throw new Error("The in-memory store is for development only");
const store = new MemoryStore();
if (process.env.DEV_ACCOUNTS_FILE) {
  const seed = JSON.parse(readFileSync(process.env.DEV_ACCOUNTS_FILE, "utf8")) as Array<{
    userId: string;
    walletAddress: string;
    walletId: string;
    contacts?: Array<{ label: string; address: string }>;
  }>;
  for (const s of seed) {
    store.accounts.set(s.userId, {
      userId: s.userId,
      walletAddress: s.walletAddress,
      walletId: s.walletId,
    });
    store.contactLists.set(
      s.userId,
      (s.contacts ?? []).map((c) => ({
        id: randomUUID(),
        label: c.label,
        address: c.address,
        addedAt: 0,
      })),
    );
  }
}

const deps: Deps = {
  store,
  sera,
  async valueInRef(token, amountRaw, owner) {
    if (token.symbol.toUpperCase() === "MYRT")
      return amountRaw / 10n ** BigInt(Math.max(0, token.decimals - 2));
    const myrt = (await sera.tokens()).find((t) => t.symbol.toUpperCase() === "MYRT");
    if (!myrt) throw new Error("MYRT not listed on Sera; cannot value payments");
    const q = await sera.quote({
      from_token: token.address,
      to_token: myrt.address,
      from_amount: amountRaw.toString(),
      owner_address: owner,
      recipient: owner,
    });
    return BigInt(q.route_params.minOutputAmount) / 10n ** BigInt(Math.max(0, myrt.decimals - 2));
  },
  strongConfirmAbove: BigInt(Number(process.env.STRONG_CONFIRM_ABOVE_MYR ?? 5000) * 100),
  approveUrl: process.env.SERA_APPROVE_URL ?? "https://app.sera.cx/approve",
  payUrl: process.env.SERA_PAY_URL ?? "https://pay.sera.cx",
  now: () => Date.now(),
  newId: () => randomUUID(),
  // Wire the Chainalysis sanctions oracle here, as the FX402 facilitator does.
  isFlagged: async () => false,
};

const server = createHttpServer({ auth, verify: makeVerifier(auth), deps, mode });
const port = Number(process.env.PORT ?? 8788);
server.listen(port, process.env.HOST ?? "0.0.0.0", () => {
  process.stdout.write(`[sera-account-mcp] listening on ${port} (mode=${mode})\n`);
});

if (process.env.PRIVY_APP_SECRET && process.env.SERA_SIGNER_KEY) {
  const exec = new PrivySeraExecutor(
    new PrivyClient({ appId: privyAppId, appSecret: process.env.PRIVY_APP_SECRET }),
    sera,
    process.env.SERA_SIGNER_KEY,
  );
  setInterval(async () => {
    for (const r of await releaseDue(store, exec, Date.now())) {
      process.stdout.write(
        `[sera-account-mcp] payment ${r.id} ${r.ok ? `sent ${r.ref}` : `failed: ${r.error}`}\n`,
      );
    }
  }, 15_000).unref();
}
