/**
 * Turns Sera tool results in a Claude response into cards the chat shows:
 * an approval waiting for the user, a queued payment with its cancel window,
 * or a link to share. Pure, so it can be tested without a browser.
 */

export type Card =
  | { kind: "approval"; id: string; tier: number; reasons: string[] }
  | {
      kind: "queued";
      paymentId: string;
      until: string;
      to: string;
      label?: string;
      amount: string;
      token: string;
      receiveAs?: string;
    }
  | { kind: "link"; url: string; title: string }
  | { kind: "error"; tool: string; message: string };

/** The parts of a content block this module reads. Matches the API's JSON. */
export interface Block {
  type: string;
  id?: string;
  name?: string;
  text?: string;
  tool_use_id?: string;
  is_error?: boolean;
  content?: unknown;
}

export const TOOL_LABELS: Record<string, string> = {
  get_balances: "Checking your balances",
  get_quote: "Getting a live quote",
  track: "Looking up your payments",
  pay_link: "Making a pay link",
  request_payment: "Making a request link",
  send: "Preparing the payment",
  cancel_payment: "Cancelling the payment",
  manage_contacts: "Checking your contacts",
  schedule: "Setting up the schedule",
  set_rate: "Preparing the rate order",
  cancel_rate: "Cancelling the rate order",
  withdraw_vault: "Preparing the withdrawal",
};

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content
      .map((c) => (c && typeof c === "object" && "text" in c ? String(c.text) : ""))
      .join("");
  return "";
}

/** The pending-action id at the end of an approve URL, if the URL looks like one. */
export function approvalId(approveUrl: unknown): string | undefined {
  if (typeof approveUrl !== "string") return undefined;
  try {
    const u = new URL(approveUrl);
    const m = /\/approve\/([A-Za-z0-9_-]{1,64})$/.exec(u.pathname);
    return m ? decodeURIComponent(m[1]) : undefined;
  } catch {
    return undefined;
  }
}

export function cardsFrom(blocks: Block[]): Card[] {
  const names = new Map<string, string>();
  const cards: Card[] = [];
  for (const b of blocks) {
    if (b.type === "mcp_tool_use" && b.id && b.name) names.set(b.id, b.name);
    if (b.type !== "mcp_tool_result" || !b.tool_use_id) continue;
    const tool = names.get(b.tool_use_id) ?? "tool";
    const text = resultText(b.content);
    if (b.is_error) {
      cards.push({ kind: "error", tool, message: text.slice(0, 300) || "Something went wrong." });
      continue;
    }
    let r: Record<string, unknown>;
    try {
      r = JSON.parse(text) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (r.status === "needs_approval") {
      const id = approvalId(r.approve_url);
      if (id)
        cards.push({
          kind: "approval",
          id,
          tier: Number(r.tier ?? 2),
          reasons: Array.isArray(r.reasons) ? r.reasons.map(String) : [],
        });
    } else if (r.status === "queued" && typeof r.payment_id === "string") {
      cards.push({
        kind: "queued",
        paymentId: r.payment_id,
        until: String(r.cancellable_until ?? ""),
        to: String(r.to ?? ""),
        label: typeof r.label === "string" ? r.label : undefined,
        amount: String(r.amount ?? ""),
        token: String(r.token ?? ""),
        receiveAs: typeof r.receive_as === "string" ? r.receive_as : undefined,
      });
    } else if (typeof r.url === "string" && /^https:\/\//.test(r.url)) {
      cards.push({
        kind: "link",
        url: r.url,
        title: tool === "request_payment" ? "Request link" : "Pay link",
      });
    }
  }
  return cards;
}

/** Text the user sees from an assistant turn (thinking and tool blocks left out). */
export function visibleText(blocks: Block[]): string {
  return blocks
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("")
    .trim();
}

export function shortAddress(a: string): string {
  return /^0x[0-9a-fA-F]{40}$/.test(a) ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}
