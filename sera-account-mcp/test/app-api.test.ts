import { afterEach, describe, expect, it } from "vitest";
import {
  callJson,
  closeAll,
  MUM,
  mcpClient,
  NEW_FRIEND,
  privyToken,
  start,
  USER,
} from "./helpers.js";

afterEach(closeAll);

async function api(base: string, path: string, init: RequestInit & { token?: string } = {}) {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${init.token ?? (await privyToken())}`,
      "content-type": "application/json",
      origin: "https://ai.test",
      ...(init.headers ?? {}),
    },
  });
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
}

describe("/app API", () => {
  it("needs a Privy token and answers CORS only for app origins", async () => {
    const { base } = await start();
    const anon = await fetch(`${base}/app/pending`);
    expect(anon.status).toBe(401);

    const ok = await fetch(`${base}/app/pending`, {
      method: "OPTIONS",
      headers: { origin: "https://ai.test" },
    });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://ai.test");

    const evil = await fetch(`${base}/app/pending`, {
      method: "OPTIONS",
      headers: { origin: "https://evil.test" },
    });
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("answers an unexpected error as JSON with CORS headers", async () => {
    const { base } = await start("full", {
      resolveAccount: async () => {
        throw new Error("PRIVY_APP_SECRET is required to look up wallets");
      },
    });
    const r = await api(base, "/app/account", {
      method: "POST",
      token: await privyToken({ sub: "did:privy:nobody" }),
    });
    expect(r.status).toBe(500);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://ai.test");
    expect(r.body.error).toBeTruthy();
  });

  it("registers the account and lists contacts", async () => {
    const { base } = await start();
    const acct = await api(base, "/app/account", { method: "POST" });
    expect(acct.status).toBe(200);
    expect(acct.body.user_id).toBe(USER);
    const c = await api(base, "/app/contacts");
    expect(c.body.contacts.map((x: { label: string }) => x.label)).toEqual(["Mum"]);
  });

  it("lists a pending send, approves it once, and hides it from other users", async () => {
    const { base } = await start();
    const mcp = await mcpClient(base);
    const r = await callJson(mcp, "send", { to: NEW_FRIEND, amount: "10", token: "USDC" });
    expect(r.body.status).toBe("needs_approval");
    const id = decodeURIComponent(String(r.body.approve_url).split("/").pop() ?? "");

    const list = await api(base, "/app/pending");
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ id, kind: "send", status: "pending" });

    const other = await api(base, `/app/pending/${id}`, {
      token: await privyToken({ sub: "did:privy:someone-else" }),
    });
    expect(other.status).toBe(404);

    const bad = await api(base, `/app/pending/${id}/decision`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    expect(bad.status).toBe(400);

    const yes = await api(base, `/app/pending/${id}/decision`, {
      method: "POST",
      body: JSON.stringify({ approve: true, result: { trade_id: "t1" } }),
    });
    expect(yes.status).toBe(200);
    expect(yes.body).toMatchObject({ status: "approved", result: { trade_id: "t1" } });

    const again = await api(base, `/app/pending/${id}/decision`, {
      method: "POST",
      body: JSON.stringify({ approve: false }),
    });
    expect(again.status).toBe(409);
    expect((await api(base, "/app/pending")).body.items).toHaveLength(0);
  });

  it("saves a contact only when the user approves adding it", async () => {
    const { base } = await start();
    const mcp = await mcpClient(base);
    const r = await callJson(mcp, "manage_contacts", {
      action: "add",
      label: "Ali",
      address: NEW_FRIEND,
    });
    const id = decodeURIComponent(String(r.body.approve_url).split("/").pop() ?? "");
    await api(base, `/app/pending/${id}/decision`, {
      method: "POST",
      body: JSON.stringify({ approve: true }),
    });
    const c = await api(base, "/app/contacts");
    expect(c.body.contacts.map((x: { label: string }) => x.label)).toEqual(["Ali", "Mum"]);
  });

  it("removing a contact also removes them from the allowance", async () => {
    const { base, store } = await start();
    const mcp = await mcpClient(base);
    const r = await callJson(mcp, "manage_contacts", { action: "remove", label: "Mum" });
    const id = decodeURIComponent(String(r.body.approve_url).split("/").pop() ?? "");
    await api(base, `/app/pending/${id}/decision`, {
      method: "POST",
      body: JSON.stringify({ approve: true }),
    });
    expect(await store.contacts(USER)).toEqual([]);
    expect((await store.allowance(USER))?.recipients).toEqual([]);
  });

  it("lists queued payments in human units and cancels one", async () => {
    const { base } = await start();
    const mcp = await mcpClient(base);
    const q = await callJson(mcp, "send", {
      to: "Mum",
      amount: "20",
      token: "USDC",
      receive_as: "MYRT",
    });
    expect(q.body.status).toBe("queued");
    const list = await api(base, "/app/payments?status=queued");
    expect(list.body.items[0]).toMatchObject({
      id: q.body.payment_id,
      to: MUM,
      label: "Mum",
      amount: "20",
      token: "USDC",
      receive_as: "MYRT",
      status: "queued",
    });
    const c = await api(base, `/app/payments/${q.body.payment_id}/cancel`, { method: "POST" });
    expect(c.body).toEqual({ cancelled: true });
    expect((await api(base, "/app/payments?status=queued")).body.items).toHaveLength(0);
  });
});
