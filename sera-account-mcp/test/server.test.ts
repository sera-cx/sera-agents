import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { DAY_MS } from "sera-guardian";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { makeVerifier } from "../src/auth.js";
import type { Deps, SeraToken } from "../src/deps.js";
import { releaseDue } from "../src/executor.js";
import { MemoryStore } from "../src/memory-store.js";
import { createHttpServer } from "../src/server.js";
import { TOOLS } from "../src/tools.js";

const APP = "app_test";
const USER = "did:privy:user1";
const WALLET = "0x1111111111111111111111111111111111111111";
const MUM = "0x2222222222222222222222222222222222222222";
const NEW_FRIEND = "0x3333333333333333333333333333333333333333";
const USDC: SeraToken = {
  symbol: "USDC",
  address: "0x00000000000000000000000000000000000000c1",
  decimals: 6,
};
const MYRT: SeraToken = {
  symbol: "MYRT",
  address: "0x00000000000000000000000000000000000000c2",
  decimals: 6,
};
const NOW = Date.UTC(2027, 0, 15, 4);

let privateKey: CryptoKey;
let keySet: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  const kp = await generateKeyPair("ES256");
  privateKey = kp.privateKey;
  keySet = createLocalJWKSet({ keys: [{ ...(await exportJWK(kp.publicKey)), alg: "ES256" }] });
});

const token = (over: { aud?: string; iss?: string; sub?: string; exp?: string } = {}) =>
  new SignJWT({ sid: "s1" })
    .setProtectedHeader({ alg: "ES256" })
    .setIssuer(over.iss ?? "privy.io")
    .setAudience(over.aud ?? APP)
    .setSubject(over.sub ?? USER)
    .setIssuedAt()
    .setExpirationTime(over.exp ?? "1h")
    .sign(privateKey);

function setup() {
  const store = new MemoryStore();
  store.accounts.set(USER, { userId: USER, walletAddress: WALLET, walletId: "w1" });
  store.contactLists.set(USER, [
    { id: "c1", label: "Mum", address: MUM, addedAt: NOW - 30 * DAY_MS },
  ]);
  store.allowances.set(USER, {
    id: "a1",
    wallet: WALLET,
    monthlyBudget: 200000n,
    perPaymentCap: 50000n,
    tokens: [USDC.address],
    recipients: [{ address: MUM, label: "Mum", addedAt: NOW - 30 * DAY_MS }],
    createdAt: NOW - DAY_MS,
    expiresAt: NOW + 60 * DAY_MS,
  });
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
    approveUrl: "https://app.sera.cx/approve",
    payUrl: "https://pay.sera.cx",
    now: () => NOW,
    newId: () => `id${++n}`,
    isFlagged: async (a) => a.toLowerCase() === "0x4444444444444444444444444444444444444444",
  };
  return { store, deps };
}

const auth = {
  privyAppId: APP,
  resourceUrl: "http://localhost/mcp",
  authorizationServers: ["https://auth.sera.cx"],
};
const servers: Array<{ close(): void }> = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

async function start(mode: "full" | "directory" = "full") {
  const { store, deps } = setup();
  const verify = makeVerifier({ ...auth, keySet });
  const server = createHttpServer({ auth, verify, deps, mode });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, store };
}

async function client(base: string) {
  const c = new Client({ name: "test", version: "1" });
  await c.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${await token()}` } },
    }),
  );
  return c;
}

const callJson = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = (await c.callTool({ name, arguments: args })) as {
    isError?: boolean;
    content: Array<{ text: string }>;
  };
  return {
    isError: r.isError === true,
    body: r.isError ? r.content[0].text : JSON.parse(r.content[0].text),
  };
};

describe("auth", () => {
  it("serves protected resource metadata", async () => {
    const { base } = await start();
    const r = await fetch(`${base}/.well-known/oauth-protected-resource`);
    expect(await r.json()).toMatchObject({
      resource: "http://localhost/mcp",
      authorization_servers: ["https://auth.sera.cx"],
    });
  });

  it.each([
    ["no token", undefined],
    ["wrong audience", { aud: "other_app" }],
    ["wrong issuer", { iss: "evil.example" }],
  ])("returns 401 with WWW-Authenticate for %s", async (_n, over) => {
    const { base } = await start();
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    };
    if (over) headers.authorization = `Bearer ${await token(over)}`;
    const r = await fetch(`${base}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain(
      'resource_metadata="http://localhost/.well-known/oauth-protected-resource"',
    );
  });
});

describe("tools", () => {
  it("lists every tool with a title and annotations", async () => {
    const { base } = await start();
    const c = await client(base);
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOLS.map((t) => t.name).sort());
    for (const t of tools) {
      expect(t.annotations?.title).toBeTruthy();
      expect(typeof t.annotations?.readOnlyHint).toBe("boolean");
    }
  });

  it("directory mode lists only tools that move no money", async () => {
    const { base } = await start("directory");
    const c = await client(base);
    const names = (await c.listTools()).tools.map((t) => t.name);
    expect(names.sort()).toEqual([
      "get_balances",
      "get_quote",
      "pay_link",
      "request_payment",
      "track",
    ]);
    for (const t of (await c.listTools()).tools) expect(t.annotations?.readOnlyHint).toBe(true);
  });

  it("reads balances for the signed-in user's wallet", async () => {
    const { base } = await start();
    const r = await callJson(await client(base), "get_balances");
    expect(r.body.wallet).toBe(WALLET);
  });

  it("queues a send to a saved contact inside the allowance, then lets the user cancel it", async () => {
    const { base, store } = await start();
    const c = await client(base);
    const r = await callJson(c, "send", {
      to: "Mum",
      amount: "100",
      token: "USDC",
      receive_as: "MYRT",
    });
    expect(r.body).toMatchObject({ status: "queued", tier: 1, to: MUM });
    expect(store.payments.get(r.body.payment_id)).toMatchObject({
      fromToken: USDC.address,
      toToken: MYRT.address,
      amountRaw: "100000000",
    });
    const cancel = await callJson(c, "cancel_payment", { payment_id: r.body.payment_id });
    expect(cancel.body.cancelled).toBe(true);
  });

  it("sends anything outside the allowance to the app for approval", async () => {
    const { base, store } = await start();
    const c = await client(base);
    const over = await callJson(c, "send", { to: "Mum", amount: "200", token: "USDC" });
    expect(over.body).toMatchObject({
      status: "needs_approval",
      tier: 2,
      approve_url: "https://app.sera.cx/approve/id1",
    });
    const stranger = await callJson(c, "send", { to: NEW_FRIEND, amount: "1", token: "USDC" });
    expect(stranger.body.reasons).toContain("recipient is not saved");
    expect(store.pendingActions).toHaveLength(2);
    expect(store.ledger.due(NOW + DAY_MS)).toHaveLength(0);
  });

  it("refuses a flagged recipient and unknown names", async () => {
    const { base } = await start();
    const c = await client(base);
    expect(
      (
        await callJson(c, "send", {
          to: "0x4444444444444444444444444444444444444444",
          amount: "1",
          token: "USDC",
        })
      ).isError,
    ).toBe(true);
    const unknown = await callJson(c, "send", { to: "Bob", amount: "1", token: "USDC" });
    expect(unknown.isError).toBe(true);
    expect(unknown.body).toMatch(/not a saved contact/);
  });

  it("treats adding a contact as tier 3", async () => {
    const { base } = await start();
    const r = await callJson(await client(base), "manage_contacts", {
      action: "add",
      label: "Ali",
      address: NEW_FRIEND,
    });
    expect(r.body).toMatchObject({ status: "needs_approval", tier: 3 });
  });
});

describe("releaseDue", () => {
  it("sends due payments once and gives budget back on failure", async () => {
    const { store, deps } = setup();
    const { TOOLS: tools } = await import("../src/tools.js");
    const send = tools.find((t) => t.name === "send")!;
    const a = (await send.run(
      { userId: USER },
      { to: "Mum", amount: "10", token: "USDC", receive_as: "MYRT" },
      deps,
    )) as { payment_id: string };
    const b = (await send.run(
      { userId: USER },
      { to: "Mum", amount: "20", token: "USDC", receive_as: "MYRT" },
      deps,
    )) as { payment_id: string };
    const allowance = (await store.allowance(USER))!;
    expect(store.ledger.committedThisMonth(allowance, NOW)).toBe(4500n + 9000n);

    expect(await releaseDue(store, { execute: async () => "trade1" }, NOW)).toEqual([]);
    const later = NOW + 11 * 60 * 1000;
    const calls: string[] = [];
    const results = await releaseDue(
      store,
      {
        execute: async (p) => {
          calls.push(p.id);
          if (p.id === b.payment_id) throw new Error("Sera said no");
          return "trade1";
        },
      },
      later,
    );
    expect(results).toEqual([
      { id: a.payment_id, ok: true, ref: "trade1" },
      { id: b.payment_id, ok: false, error: "Sera said no" },
    ]);
    expect(store.ledger.committedThisMonth(allowance, later)).toBe(4500n);
    expect(await releaseDue(store, { execute: async () => "x" }, later)).toEqual([]);
    expect(calls).toHaveLength(2);
  });
});
