import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { verifyPrivy } from "@/lib/server/auth";
import { allowTurn } from "@/lib/server/limits";
import { SYSTEM_PROMPT } from "@/lib/server/prompt";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MODEL = process.env.SERA_AI_MODEL ?? "claude-opus-5-5";
const MCP_URL = process.env.SERA_MCP_URL ?? "https://mcp.sera.cx/mcp";
const NETWORK =
  process.env.NEXT_PUBLIC_SERA_NETWORK === "mainnet"
    ? "Ethereum mainnet"
    : "Sepolia testnet (test money)";
const MAX_BODY = 512 * 1024;
const MAX_MESSAGES = 80;
const MAX_USER_TEXT = 2000;

const anthropic = new Anthropic();

function bad(status: number, error: string) {
  return Response.json({ error }, { status });
}

/** Checks the shape the client sends: alternating turns, ending with the user's new text. */
function readMessages(body: unknown): BetaMessageParam[] | string {
  if (
    !body ||
    typeof body !== "object" ||
    !Array.isArray((body as { messages?: unknown }).messages)
  )
    return "messages is required";
  const messages = (body as { messages: unknown[] }).messages;
  if (messages.length === 0 || messages.length > MAX_MESSAGES) return "too many messages";
  for (const [i, m] of messages.entries()) {
    if (!m || typeof m !== "object") return "bad message";
    const { role, content } = m as { role?: unknown; content?: unknown };
    if (role !== (i % 2 === 0 ? "user" : "assistant"))
      return "turns must alternate, starting with the user";
    if (typeof content !== "string" && !Array.isArray(content)) return "bad message content";
  }
  const last = messages[messages.length - 1] as { role: string; content: unknown };
  if (
    typeof last.content !== "string" ||
    !last.content.trim() ||
    last.content.length > MAX_USER_TEXT
  )
    return `your message must be 1 to ${MAX_USER_TEXT} characters`;
  return messages as BetaMessageParam[];
}

export async function POST(req: Request) {
  const user = await verifyPrivy(req.headers.get("authorization"));
  if (!user) return bad(401, "Sign in again to keep chatting.");
  if (!allowTurn(user.userId))
    return bad(429, "You're sending messages quickly. Try again in a few minutes.");

  const raw = await req.text();
  if (raw.length > MAX_BODY) return bad(413, "This conversation is too long. Start a new chat.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return bad(400, "invalid JSON");
  }
  const messages = readMessages(parsed);
  if (typeof messages === "string") return bad(400, messages);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(encoder.encode(`${JSON.stringify(o)}\n`));
      try {
        const s = anthropic.beta.messages.stream(
          {
            model: MODEL,
            max_tokens: 16000,
            betas: ["mcp-client-2025-11-20", "server-side-fallback-2026-07-01"],
            fallbacks: "default",
            thinking: { type: "adaptive" },
            output_config: { effort: "medium" },
            cache_control: { type: "ephemeral" },
            // Kept identical on every turn of every chat: the history check on
            // replayed thinking blocks and the prompt cache both need it stable.
            system: [{ type: "text", text: `${SYSTEM_PROMPT}\n\nNetwork: ${NETWORK}.` }],
            mcp_servers: [
              { type: "url", name: "sera", url: MCP_URL, authorization_token: user.token },
            ],
            tools: [{ type: "mcp_toolset", mcp_server_name: "sera" }],
            messages,
          },
          { signal: req.signal },
        );
        s.on("streamEvent", (e) => {
          if (e.type === "content_block_start" && e.content_block.type === "mcp_tool_use")
            send({ type: "tool", name: e.content_block.name });
          if (e.type === "content_block_delta" && e.delta.type === "text_delta")
            send({ type: "text", text: e.delta.text });
        });
        const msg = await s.finalMessage();
        if (msg.stop_reason === "refusal") {
          send({
            type: "error",
            message: "Sera can't help with that one. Try asking another way.",
          });
        }
        send({ type: "done", content: msg.content, stop_reason: msg.stop_reason });
      } catch (e) {
        let message = "Sera is unavailable right now. Try again in a moment.";
        if (e instanceof Anthropic.RateLimitError) message = "Sera is busy. Try again in a minute.";
        else if (e instanceof Anthropic.BadRequestError) {
          console.error("[chat] bad request", e.message);
          message = "That conversation couldn't continue. Start a new chat.";
        } else if (e instanceof Anthropic.APIError)
          console.error("[chat] api error", e.status, e.message);
        else if (!(e instanceof Error && e.name === "AbortError"))
          console.error("[chat] failed", e);
        send({ type: "error", message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
    },
  });
}
