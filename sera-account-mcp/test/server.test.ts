import { DAY_MS } from "sera-guardian";
import { afterEach, describe, expect, it } from "vitest";
import { releaseDue } from "../src/executor.js";
import { TOOLS } from "../src/tools.js";
import {
  callJson,
  closeAll,
  MCP_TOOLS_DIRECTORY,
  MUM,
  MYRT,
  mcpClient,
  NEW_FRIEND,
  NOW,
  privyToken,
  setup,
  start,
  USDC,
  USER,
  WALLET,
} from "./helpers.js";

afterEach(closeAll);

describe("resource server", () => {
  it("serves protected resource metadata pointing at Sign in with Sera", async () => {
    const { base } = await start();
    const r = await fetch(`${base}/.well-known/oauth-protected-resource`);
    expect(await r.json()).toMatchObject({
      resource: "http://mcp.test/mcp",
      authorization_servers: ["http://mcp.test"],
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
    if (over) headers.authorization = `Bearer ${await privyToken(over)}`;
    const r = await fetch(`${base}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain(
      'resource_metadata="http://mcp.test/.well-known/oauth-protected-resource"',
    );
  });
});

describe("tools", () => {
  it("lists every tool with a title and annotations", async () => {
    const { base } = await start();
    const { tools } = await (await mcpClient(base)).listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOLS.map((t) => t.name).sort());
    for (const t of tools) {
      expect(t.annotations?.title).toBeTruthy();
      expect(typeof t.annotations?.readOnlyHint).toBe("boolean");
    }
  });

  it("directory mode lists only tools that move no money", async () => {
    const { base } = await start("directory");
    const { tools } = await (await mcpClient(base)).listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(MCP_TOOLS_DIRECTORY);
    for (const t of tools) {
      expect(t.annotations?.destructiveHint).toBe(false);
      // request_payment saves a link, so it must not claim to only read
      expect(t.annotations?.readOnlyHint).toBe(t.name !== "request_payment");
    }
  });

  it.each([
    ["schedule", { to: "Mum", amount: "300", token: "MYR", every: "month" }],
    ["set_rate", { from: "USDC", to: "MYR", amount: "200", rate: "4.80", per: "USDC" }],
  ])("%s refuses a currency code and names the token to use", async (name, args) => {
    const { base, store } = await start();
    const r = await callJson(await mcpClient(base), name, args);
    expect(r.isError).toBe(true);
    expect(r.body).toContain("Sera does not support MYR. For MYR, use one of: MYRT");
    expect(await store.listPending(USER)).toEqual([]);
  });

  it("set_rate keeps which coin the rate is for, and refuses any other coin", async () => {
    const { base, store } = await start();
    const c = await mcpClient(base);
    const order = { from: "MYRT", to: "USDC", amount: "780", rate: "3.90" };
    expect((await callJson(c, "set_rate", { ...order, per: "usdc" })).body.status).toBe(
      "needs_approval",
    );
    expect((await store.listPending(USER))[0].details).toEqual({ ...order, per: "USDC" });
    expect((await callJson(c, "set_rate", order)).isError).toBe(true);
    const same = await callJson(c, "set_rate", { ...order, to: "MYRT", per: "MYRT" });
    expect(same.isError).toBe(true);
  });

  it("reads balances for the signed-in user's wallet", async () => {
    const { base } = await start();
    expect((await callJson(await mcpClient(base), "get_balances")).body.wallet).toBe(WALLET);
  });

  it("queues a send to a saved contact inside the allowance, then lets the user cancel it", async () => {
    const { base, store } = await start();
    const c = await mcpClient(base);
    const r = await callJson(c, "send", {
      to: "Mum",
      amount: "100",
      token: "USDC",
      receive_as: "MYRT",
    });
    expect(r.body).toMatchObject({ status: "queued", tier: 1, to: MUM, receive_as: "MYRT" });
    const [due] = await store.ledger.due(NOW + DAY_MS);
    expect(due).toMatchObject({
      fromToken: USDC.address,
      toToken: MYRT.address,
      amountRaw: "100000000",
      amountRef: 45000n,
    });
    expect(
      (await callJson(c, "cancel_payment", { payment_id: r.body.payment_id })).body.cancelled,
    ).toBe(true);
    expect(await store.ledger.status(r.body.payment_id)).toBe("cancelled");
  });

  it("does not let another user cancel a payment", async () => {
    const { base } = await start();
    const r = await callJson(await mcpClient(base), "send", {
      to: "Mum",
      amount: "10",
      token: "USDC",
    });
    const other = await mcpClient(base, await privyToken({ sub: "did:privy:someone-else" }));
    expect(
      (await callJson(other, "cancel_payment", { payment_id: r.body.payment_id })).body.cancelled,
    ).toBe(false);
  });

  it("sends anything outside the allowance to the app for approval", async () => {
    const { base, sql, store } = await start();
    const c = await mcpClient(base);
    const over = await callJson(c, "send", { to: "Mum", amount: "200", token: "USDC" });
    expect(over.body).toMatchObject({
      status: "needs_approval",
      tier: 2,
      approve_url: "https://fx.test/approve/id1",
    });
    const stranger = await callJson(c, "send", { to: NEW_FRIEND, amount: "1", token: "USDC" });
    expect(stranger.body.reasons).toContain("this person is not on your automatic payments list");
    expect((await sql.query(`SELECT * FROM pending_actions`)).rows).toHaveLength(2);
    expect(await store.ledger.due(NOW + DAY_MS)).toHaveLength(0);
  });

  it("stops at the monthly budget even when payments arrive together", async () => {
    const { deps, store } = await setup();
    const send = TOOLS.find((t) => t.name === "send");
    // Budget RM2,000, cap RM500: 4 x 110 USDC (RM495 each) fit, a fifth does not.
    const results = (await Promise.all(
      Array.from({ length: 5 }, () =>
        send?.run(
          { userId: USER, scopes: ["sera.read", "sera.pay"] },
          { to: "Mum", amount: "110", token: "USDC" },
          deps,
        ),
      ),
    )) as Array<{ status: string }>;
    expect(results.filter((r) => r.status === "queued")).toHaveLength(4);
    expect(results.filter((r) => r.status === "needs_approval")).toHaveLength(1);
    expect(await store.ledger.due(NOW + DAY_MS)).toHaveLength(4);
  });

  it("refuses unknown names and treats adding a contact as tier 3", async () => {
    const { base } = await start();
    const c = await mcpClient(base);
    const unknown = await callJson(c, "send", { to: "Bob", amount: "1", token: "USDC" });
    expect(unknown.isError).toBe(true);
    expect(unknown.body).toMatch(/not a saved contact/);
    expect(
      (await callJson(c, "manage_contacts", { action: "add", label: "Ali", address: NEW_FRIEND }))
        .body,
    ).toMatchObject({
      status: "needs_approval",
      tier: 3,
    });
  });
});

describe("releaseDue", () => {
  it("sends due payments once and gives budget back on failure", async () => {
    const { store, deps } = await setup();
    const send = TOOLS.find((t) => t.name === "send");
    const p = { userId: USER, scopes: ["sera.read", "sera.pay"] };
    const a = (await send?.run(
      p,
      { to: "Mum", amount: "10", token: "USDC", receive_as: "MYRT" },
      deps,
    )) as { payment_id: string };
    const b = (await send?.run(
      p,
      { to: "Mum", amount: "20", token: "USDC", receive_as: "MYRT" },
      deps,
    )) as { payment_id: string };
    const allowance = await store.allowance(USER);
    if (!allowance) throw new Error("no allowance");
    expect(await store.ledger.committedThisMonth(allowance, NOW)).toBe(4500n + 9000n);

    expect(await releaseDue(store, { execute: async () => "trade1" }, NOW)).toEqual([]);
    const later = NOW + 11 * 60 * 1000;
    const calls: string[] = [];
    const results = await releaseDue(
      store,
      {
        execute: async (pay) => {
          calls.push(pay.id);
          if (pay.id === b.payment_id) throw new Error("Sera said no");
          return "trade1";
        },
      },
      later,
    );
    expect(results).toEqual([
      { id: a.payment_id, ok: true, ref: "trade1" },
      { id: b.payment_id, ok: false, error: "Sera said no" },
    ]);
    expect(await store.ledger.committedThisMonth(allowance, later)).toBe(4500n);
    expect(await store.ledger.status(a.payment_id)).toBe("released");
    expect(await releaseDue(store, { execute: async () => "x" }, later)).toEqual([]);
    expect(calls).toHaveLength(2);
  });

  it("claims a payment only once", async () => {
    const { store, deps } = await setup();
    const send = TOOLS.find((t) => t.name === "send");
    const r = (await send?.run(
      { userId: USER, scopes: ["sera.pay"] },
      { to: "Mum", amount: "10", token: "USDC" },
      deps,
    )) as { payment_id: string };
    expect(
      await Promise.all([store.ledger.claim(r.payment_id), store.ledger.claim(r.payment_id)]),
    ).toEqual([true, false]);
  });
});
