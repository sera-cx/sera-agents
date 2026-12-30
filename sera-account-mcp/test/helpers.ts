import { generateKeyPairSync } from "node:crypto";
import type { AddressInfo } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { DAY_MS } from "sera-guardian";
import { makeVerifier } from "../src/auth.js";
import { fromPGlite, migrate, type Sql } from "../src/db.js";
import type { Deps, SeraToken } from "../src/deps.js";
import { makeOAuth } from "../src/oauth.js";
import { PgStore } from "../src/pg-store.js";
import { createHttpServer } from "../src/server.js";

export const APP = "app_test";
export const USER = "did:privy:user1";
export const WALLET = "0x1111111111111111111111111111111111111111";
export const MUM = "0x2222222222222222222222222222222222222222";
export const NEW_FRIEND = "0x3333333333333333333333333333333333333333";
export const USDC: SeraToken = {
  symbol: "USDC",
  address: "0x00000000000000000000000000000000000000c1",
  decimals: 6,
};
export const MYRT: SeraToken = {
  symbol: "MYRT",
  address: "0x00000000000000000000000000000000000000c2",
  decimals: 6,
  currency: "MYR",
};
export const NOW = Date.UTC(2027, 0, 15, 4);
export const ISSUER = "http://mcp.test";
export const RESOURCE = `${ISSUER}/mcp`;
export const CONNECT = "https://fx.test/connect";
export const MCP_TOOLS_DIRECTORY = [
  "check_payment_requests",
  "get_balances",
  "get_quote",
  "pay_link",
  "request_payment",
  "track",
];

const privyKeys = await generateKeyPair("ES256");
const privyJwks = createLocalJWKSet({
  keys: [{ ...(await exportJWK(privyKeys.publicKey)), alg: "ES256" }],
});

export const privyToken = (over: { aud?: string; iss?: string; sub?: string } = {}) =>
  new SignJWT({ sid: "s1" })
    .setProtectedHeader({ alg: "ES256" })
    .setIssuer(over.iss ?? "privy.io")
    .setAudience(over.aud ?? APP)
    .setSubject(over.sub ?? USER)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(privyKeys.privateKey);

export async function seed(sql: Sql) {
  await sql.query(`INSERT INTO accounts VALUES ($1,$2,'w1',0)`, [USER, WALLET]);
  await sql.query(`INSERT INTO contacts VALUES ('c1',$1,'Mum',$2,$3)`, [
    USER,
    MUM,
    NOW - 30 * DAY_MS,
  ]);
  await sql.query(
    `INSERT INTO allowances (id, user_id, wallet, monthly_budget, per_payment_cap, tokens, created_at, expires_at)
     VALUES ('a1',$1,$2,200000,50000,$3,$4,$5)`,
    [USER, WALLET, [USDC.address], NOW - DAY_MS, NOW + 60 * DAY_MS],
  );
  await sql.query(`INSERT INTO allowance_recipients VALUES ('a1',$1,'Mum',$2)`, [
    MUM,
    NOW - 30 * DAY_MS,
  ]);
}

export async function setup() {
  const sql = fromPGlite(new PGlite());
  await migrate(sql);
  await seed(sql);
  const store = new PgStore(sql);
  let n = 0;
  const deps: Deps = {
    store,
    sera: {
      tokens: async () => [USDC, MYRT],
      balances: async () => ({ balances: [{ symbol: "USDC", amount: "100" }] }),
      quote: async () => ({
        uuid: "q1",
        route_params: { minOutputAmount: "1", maxInputAmount: "1" },
      }),
      orders: async () => ({ orders: [] }),
    },
    // 1 USDC = RM4.50
    valueInRef: async (_t, raw) => (raw * 450n) / 1_000_000n,
    strongConfirmAbove: 500000n,
    approveUrl: "https://fx.test/approve",
    payUrl: "https://pay.test",
    now: () => NOW,
    newId: () => `id${++n}`,
  };
  return { sql, store, deps };
}

const servers: Array<{ close(): void }> = [];
export function closeAll() {
  for (const s of servers.splice(0)) s.close();
}

export async function start(
  mode: "full" | "directory" = "full",
  opts: { resolveAccount?: (userId: string) => Promise<undefined> } = {},
) {
  const { sql, store, deps } = await setup();
  const pem = generateKeyPairSync("ec", { namedCurve: "P-256" })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
  const oauth = await makeOAuth(
    { issuer: ISSUER, resource: RESOURCE, connectUrl: CONNECT, signingKeyPem: pem },
    sql,
  );
  const auth = {
    privyAppId: APP,
    keySet: privyJwks,
    resourceUrl: RESOURCE,
    authorizationServers: [ISSUER],
    sera: { issuer: ISSUER, publicJwk: oauth.publicJwk },
  };
  const server = createHttpServer({
    auth,
    verify: makeVerifier(auth),
    deps,
    mode,
    oauth: {
      server: oauth,
      verifyPrivy: makeVerifier({
        privyAppId: APP,
        keySet: privyJwks,
        resourceUrl: RESOURCE,
        authorizationServers: [ISSUER],
      }),
      connectOrigin: "https://fx.test",
      resolveAccount: (u) => store.account(u),
    },
    app: {
      origins: ["https://ai.test"],
      verifyPrivy: makeVerifier({
        privyAppId: APP,
        keySet: privyJwks,
        resourceUrl: RESOURCE,
        authorizationServers: [ISSUER],
      }),
      resolveAccount: opts.resolveAccount ?? ((u) => store.account(u)),
    },
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, sql, store, deps };
}

export async function mcpClient(base: string, bearer?: string) {
  const c = new Client({ name: "test", version: "1" });
  await c.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${bearer ?? (await privyToken())}` } },
    }),
  );
  return c;
}

export const callJson = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = (await c.callTool({ name, arguments: args })) as {
    isError?: boolean;
    content: Array<{ text: string }>;
  };
  return {
    isError: r.isError === true,
    body: r.isError ? r.content[0].text : JSON.parse(r.content[0].text),
  };
};
