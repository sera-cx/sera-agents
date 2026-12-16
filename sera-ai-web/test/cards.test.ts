import assert from "node:assert/strict";
import { test } from "node:test";
import { approvalId, cardsFrom, visibleText } from "../src/lib/cards.ts";

const use = (id: string, name: string) => ({ type: "mcp_tool_use", id, name });
const result = (id: string, body: unknown, is_error = false) => ({
  type: "mcp_tool_result",
  tool_use_id: id,
  is_error,
  content: [{ type: "text", text: typeof body === "string" ? body : JSON.stringify(body) }],
});

test("approval, queued and link cards come from Sera tool results", () => {
  const cards = cardsFrom([
    use("a", "send"),
    result("a", {
      status: "needs_approval",
      tier: 3,
      reasons: ["new recipient"],
      approve_url: "https://ai.sera.cx/approve/abc-123",
    }),
    use("b", "send"),
    result("b", {
      status: "queued",
      payment_id: "p1",
      cancellable_until: "2027-01-01T00:10:00Z",
      to: "0x2222222222222222222222222222222222222222",
      label: "Mum",
      amount: "20",
      token: "USDC",
      receive_as: "MYRT",
    }),
    use("c", "request_payment"),
    result("c", { url: "https://pay.sera.cx/request?to=0x1" }),
  ]);
  assert.deepEqual(cards[0], {
    kind: "approval",
    id: "abc-123",
    tier: 3,
    reasons: ["new recipient"],
  });
  assert.equal(cards[1].kind, "queued");
  assert.deepEqual(cards[2], {
    kind: "link",
    url: "https://pay.sera.cx/request?to=0x1",
    title: "Request link",
  });
});

test("ignores links that are not https and approve URLs it can't read", () => {
  assert.deepEqual(
    cardsFrom([use("a", "pay_link"), result("a", { url: "javascript:alert(1)" })]),
    [],
  );
  assert.equal(approvalId("https://ai.sera.cx/approve/../../x"), undefined);
  assert.equal(approvalId("not a url"), undefined);
});

test("tool errors become error cards; visible text skips thinking", () => {
  const blocks = [
    { type: "thinking", text: "secret" },
    { type: "text", text: "Hello " },
    use("a", "get_balances"),
    result("a", "No Sera wallet for this sign-in.", true),
    { type: "text", text: "there" },
  ];
  assert.equal(visibleText(blocks), "Hello there");
  assert.deepEqual(cardsFrom(blocks), [
    { kind: "error", tool: "get_balances", message: "No Sera wallet for this sign-in." },
  ]);
});
