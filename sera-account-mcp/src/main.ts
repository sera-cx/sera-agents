/**
 * mcp.sera.cx entry point.
 *
 * Env:
 *   PRIVY_APP_ID                     required
 *   PRIVY_APP_SECRET                 required for sign-in (looks up the user's wallet) and the executor
 *   DATABASE_URL                     Postgres; required when NODE_ENV=production
 *   MCP_ISSUER                       default https://mcp.sera.cx (the MCP endpoint is $MCP_ISSUER/mcp)
 *   MCP_SIGNING_KEY                  PKCS8 PEM, ES256, signs access tokens; required in production
 *   SERA_CONNECT_URL                 the Sera app's consent page, default https://fx.sera.cx/connect
 *   MCP_MODE                         full (default) or directory
 *   SERA_API_URL                     default https://api.sera.cx/api/v1
 *   SERA_API_KEY, SERA_API_SECRET    for history (balances fall back to on-chain reads)
 *   SERA_RPC_URL                     JSON-RPC for on-chain balances (default publicnode for the network)
 *   SERA_APPROVE_URL, SERA_PAY_URL   app links (defaults https://fx.sera.cx/ai/approve, https://pay.sera.cx)
 *   MONETAPAY_KEY                    turns on "pay me" links; same value as SERA_PARTNER_KEY on MonetaPay
 *   MONETAPAY_URL                    default https://monetapay.to
 *   STRONG_CONFIRM_ABOVE_MYR         default 5000
 *   SERA_SIGNER_KEY                  enables the executor for tier 1 payments (base64 PKCS8 P-256)
 *   SERA_APP_ORIGINS                 comma-separated browser origins for /app/* (default https://fx.sera.cx)
 */
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { PrivyClient } from "@privy-io/node";
import pg from "pg";
import { makeVerifier } from "./auth.js";
import { fromPGlite, fromPgPool, migrate, type Sql } from "./db.js";
import type { Account, Deps } from "./deps.js";
import { releaseDue } from "./executor.js";
import { MonetaPay } from "./monetapay.js";
import { makeOAuth } from "./oauth.js";
import { PgStore } from "./pg-store.js";
import { PrivySeraExecutor } from "./privy-executor.js";
import { SeraClient } from "./sera.js";
import { createHttpServer } from "./server.js";

const production = process.env.NODE_ENV === "production";
function need(name: string) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required`);
  return v;
}

async function database(): Promise<Sql> {
  if (process.env.DATABASE_URL)
    return fromPgPool(new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 }));
  if (production) throw new Error("DATABASE_URL is required in production");
  process.stdout.write(
    "[sera-account-mcp] no DATABASE_URL: using an in-memory PGlite database (development only)\n",
  );
  const { PGlite } = await import("@electric-sql/pglite");
  return fromPGlite(new PGlite());
}

function signingKey(): string {
  if (process.env.MCP_SIGNING_KEY) return process.env.MCP_SIGNING_KEY.replace(/\\n/g, "\n");
  if (production) throw new Error("MCP_SIGNING_KEY is required in production");
  process.stdout.write(
    "[sera-account-mcp] no MCP_SIGNING_KEY: using a throwaway key (development only)\n",
  );
  return generateKeyPairSync("ec", { namedCurve: "P-256" })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
}

const privyAppId = need("PRIVY_APP_ID");
const trustClaimedWallet = process.env.SERA_DEV_TRUST_CLAIMED_WALLET === "1";
if (trustClaimedWallet && production)
  throw new Error("SERA_DEV_TRUST_CLAIMED_WALLET is for local testing only");
if (trustClaimedWallet)
  process.stdout.write(
    "[sera-account-mcp] SERA_DEV_TRUST_CLAIMED_WALLET=1: wallets are taken from the browser (development only)\n",
  );
if (production) need("PRIVY_APP_SECRET");
const privy = process.env.PRIVY_APP_SECRET
  ? new PrivyClient({ appId: privyAppId, appSecret: process.env.PRIVY_APP_SECRET })
  : undefined;
const issuer = (process.env.MCP_ISSUER ?? "https://mcp.sera.cx").replace(/\/$/, "");
const resource = `${issuer}/mcp`;
const connectUrl = process.env.SERA_CONNECT_URL ?? "https://fx.sera.cx/connect";
const mode = process.env.MCP_MODE === "directory" ? "directory" : "full";

const sql = await database();
await migrate(sql);
const store = new PgStore(sql);
const oauth = await makeOAuth({ issuer, resource, connectUrl, signingKeyPem: signingKey() }, sql);

const auth = {
  privyAppId,
  resourceUrl: resource,
  authorizationServers: [issuer],
  sera: { issuer, publicJwk: oauth.publicJwk },
};
const privyOnly = makeVerifier({
  privyAppId,
  resourceUrl: resource,
  authorizationServers: [issuer],
});

/**
 * The wallet the Sera app uses for this user: the Ethereum embedded wallet if
 * there is one, otherwise their first linked Ethereum wallet (MetaMask etc.).
 */
async function resolveAccount(userId: string, claimed?: string): Promise<Account | undefined> {
  const known = await store.account(userId);
  if (known) return known;
  // Local testing without the Privy app secret: take the wallet the browser reports. Anyone with
  // a valid sign-in could claim any address this way, so it is refused in production.
  if (!privy && trustClaimedWallet && claimed && /^0x[0-9a-fA-F]{40}$/.test(claimed)) {
    const acct: Account = { userId, walletAddress: claimed };
    await store.upsertAccount(acct);
    return acct;
  }
  if (!privy) throw new Error("PRIVY_APP_SECRET is required to look up wallets");
  const user = await privy.users()._get(userId);
  type W = {
    type?: string;
    connector_type?: string;
    chain_type?: string;
    id?: string | null;
    address?: string;
    wallet_index?: number;
  };
  const eth = (user.linked_accounts as W[]).filter(
    (a) => a.type === "wallet" && a.chain_type === "ethereum" && a.address,
  );
  const embedded = eth
    .filter((a) => a.connector_type === "embedded" && a.id)
    .sort((a, b) => (a.wallet_index ?? 0) - (b.wallet_index ?? 0))[0];
  const w = embedded ?? eth[0];
  if (!w?.address) return undefined;
  const acct: Account = { userId, walletAddress: w.address, walletId: embedded?.id ?? undefined };
  await store.upsertAccount(acct);
  return acct;
}

const seraApiUrl = process.env.SERA_API_URL ?? "https://api.sera.cx/api/v1";
const sera = new SeraClient(
  seraApiUrl,
  process.env.SERA_API_KEY && process.env.SERA_API_SECRET
    ? { key: process.env.SERA_API_KEY, secret: process.env.SERA_API_SECRET }
    : undefined,
  // Balances without an API key are read on-chain, on the network SERA_API_URL serves.
  process.env.SERA_RPC_URL ??
    (seraApiUrl.includes("testnet")
      ? "https://ethereum-sepolia-rpc.publicnode.com"
      : "https://ethereum-rpc.publicnode.com"),
);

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
  approveUrl: process.env.SERA_APPROVE_URL ?? "https://fx.sera.cx/ai/approve",
  // Links are for the network Sera runs on here, so test links never ask for real money.
  requests: process.env.MONETAPAY_KEY
    ? new MonetaPay(
        process.env.MONETAPAY_URL || "https://monetapay.to",
        process.env.MONETAPAY_KEY,
        seraApiUrl.includes("testnet") ? "sepolia" : "ethereum",
      )
    : undefined,
  payUrl: process.env.SERA_PAY_URL ?? "https://pay.sera.cx",
  now: () => Date.now(),
  newId: () => randomUUID(),
};

const server = createHttpServer({
  auth,
  verify: makeVerifier(auth),
  deps,
  mode,
  oauth: {
    server: oauth,
    verifyPrivy: privyOnly,
    connectOrigin: new URL(connectUrl).origin,
    resolveAccount,
  },
  app: {
    origins: (process.env.SERA_APP_ORIGINS ?? "https://fx.sera.cx")
      .split(",")
      .map((o) => o.trim().replace(/\/$/, ""))
      .filter(Boolean),
    verifyPrivy: privyOnly,
    resolveAccount,
  },
});
const port = Number(process.env.PORT ?? 8788);
server.listen(port, process.env.HOST ?? "0.0.0.0", () => {
  process.stdout.write(
    `[sera-account-mcp] listening on ${port} (mode=${mode}, issuer=${issuer})\n`,
  );
});

if (privy && process.env.SERA_SIGNER_KEY) {
  const exec = new PrivySeraExecutor(privy, sera, process.env.SERA_SIGNER_KEY);
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      for (const r of await releaseDue(store, exec, Date.now())) {
        process.stdout.write(
          `[sera-account-mcp] payment ${r.id} ${r.ok ? `sent ${r.ref}` : `failed: ${r.error}`}\n`,
        );
      }
    } finally {
      running = false;
    }
  }, 15_000).unref();
}
