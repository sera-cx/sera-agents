import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { MonetaPay } from "../src/monetapay.js";
import { callJson, closeAll, mcpClient, start, USER, WALLET } from "./helpers.js";

const KEY = "k".repeat(32);
const LINK = {
  id: "abc",
  url: "https://pay.test/invoice/abc",
  status: "pending",
  amount: "20",
  currency: "MYRT",
  note: "Badminton",
  test: true,
  created_at: "2026-12-30T00:00:00.000Z",
  expires_at: null,
  paid_at: null,
};

const open: Array<{ close(): void }> = [];
afterEach(() => {
  closeAll();
  for (const s of open.splice(0)) s.close();
});

/** Stands in for monetapay.to and keeps what it was asked. */
async function monetaPay(status: number, answer: unknown) {
  const calls: Array<{ method?: string; url?: string; auth?: string; body?: unknown }> = [];
  const server = createServer(async (req: IncomingMessage, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    calls.push({
      method: req.method,
      url: req.url,
      auth: req.headers.authorization,
      body: raw ? JSON.parse(raw) : undefined,
    });
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(answer));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  open.push(server);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { base, deps } = await start("directory");
  deps.requests = new MonetaPay(url, KEY, "sepolia");
  return { calls, client: await mcpClient(base) };
}

describe("pay me links", () => {
  it("asks MonetaPay for a link paid into the signed-in user's own wallet", async () => {
    const { calls, client } = await monetaPay(201, LINK);
    const r = await callJson(client, "request_payment", {
      amount: "20",
      token: "myrt",
      note: "Badminton",
      name: "Aisha",
    });
    expect(r.body).toEqual({
      id: "abc",
      url: LINK.url,
      status: "pending",
      amount: "20",
      token: "MYRT",
      note: "Badminton",
      test_money: true,
      created_at: LINK.created_at,
    });
    expect(calls).toEqual([
      {
        method: "POST",
        url: "/api/sera/requests",
        auth: `Bearer ${KEY}`,
        body: {
          user_id: USER,
          wallet_address: WALLET,
          network: "sepolia",
          amount: "20",
          currency: "MYRT",
          note: "Badminton",
          name: "Aisha",
        },
      },
    ]);
  });

  it("reads back the user's own links and whether they are paid", async () => {
    const paid = { ...LINK, status: "paid", paid_at: "2026-12-30T01:00:00.000Z" };
    const { calls, client } = await monetaPay(200, { data: [paid] });
    const r = await callJson(client, "check_payment_requests");
    expect(r.body.requests).toMatchObject([{ id: "abc", status: "paid", paid_at: paid.paid_at }]);
    const asked = new URL(calls[0].url ?? "", "http://x").searchParams;
    expect(asked.get("user_id")).toBe(USER);
    expect(asked.get("network")).toBe("sepolia");
  });

  it.each([
    [400, { code: "coin_not_supported", message: "MYRT can't be requested yet" }, "MYRT can't be"],
    [404, { code: "not_found", message: "Unknown API endpoint" }, "aren't working right now"],
    [401, { code: "unauthorized", message: "Wrong or missing key" }, "aren't working right now"],
    [500, { code: "internal_error", message: "secret detail" }, "aren't working right now"],
  ])("on a %s it gives no link and says why in plain words", async (status, error, says) => {
    const { client } = await monetaPay(status, { error });
    const r = await callJson(client, "request_payment", { amount: "20", token: "MYRT" });
    expect(r.isError).toBe(true);
    expect(r.body).toContain(says);
  });

  it("says a link id is not theirs", async () => {
    const { client } = await monetaPay(404, {
      error: { code: "not_found", message: "Payment request not found" },
    });
    const r = await callJson(client, "check_payment_requests", { id: "someone-elses" });
    expect(r).toEqual({ isError: true, body: "No payment request with that id." });
  });

  it("never hands out a link when MonetaPay is not set up", async () => {
    const { base } = await start();
    const r = await callJson(await mcpClient(base), "request_payment", {
      amount: "20",
      token: "MYRT",
    });
    expect(r).toEqual({ isError: true, body: "Payment links are not switched on yet." });
  });
});
