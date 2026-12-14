/**
 * HTTP front for mcp.sera.cx: protected resource metadata, a health check, and
 * the Streamable HTTP MCP endpoint at /mcp behind a bearer token.
 */
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  type AuthConfig,
  AuthError,
  type Principal,
  protectedResourceMetadata,
  wwwAuthenticate,
} from "./auth.js";
import type { Deps } from "./deps.js";
import { ToolError, toolsFor } from "./tools.js";

const MAX_BODY = 256 * 1024;

export interface ServerConfig {
  auth: AuthConfig;
  verify(authorization: string | undefined): Promise<Principal>;
  deps: Deps;
  /** "directory" registers only the tools connector directories allow. */
  mode: "full" | "directory";
}

function json(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(body));
}

export function buildMcpServer(principal: Principal, cfg: ServerConfig): McpServer {
  const server = new McpServer({ name: "sera", version: "0.1.0" });
  // registerTool's generics hit TS2589 with zod shapes (same as agents-gateway); zod still validates at runtime.
  const register = (server.registerTool as any).bind(server);
  for (const t of toolsFor(cfg.mode)) {
    const hasInput = Object.keys(t.shape).length > 0;
    register(
      t.name,
      {
        title: t.title,
        description: t.description,
        annotations: {
          title: t.title,
          readOnlyHint: t.readOnly,
          destructiveHint: false,
          idempotentHint: t.readOnly,
          openWorldHint: !t.readOnly,
        },
        ...(hasInput ? { inputSchema: t.shape } : {}),
      },
      async (args: unknown) => {
        try {
          const out = await t.run(principal, hasInput ? (args ?? {}) : {}, cfg.deps);
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(out, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
              },
            ],
          };
        } catch (e) {
          if (e instanceof ToolError)
            return { isError: true, content: [{ type: "text", text: e.message }] };
          process.stderr.write(
            `[sera-account-mcp] ${t.name} failed: ${e instanceof Error ? (e.stack ?? e.message) : e}\n`,
          );
          return { isError: true, content: [{ type: "text", text: "internal error" }] };
        }
      },
    );
  }
  return server;
}

async function readBody(
  req: IncomingMessage,
): Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }> {
  if (req.method !== "POST") return { ok: true, body: undefined };
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    total += (c as Buffer).length;
    if (total > MAX_BODY) return { ok: false, status: 413, error: "request body too large" };
    chunks.push(c as Buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return { ok: true, body: undefined };
  try {
    return { ok: true, body: JSON.parse(raw) };
  } catch {
    return { ok: false, status: 400, error: "invalid JSON body" };
  }
}

export function createHttpServer(cfg: ServerConfig) {
  return http.createServer(async (req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    try {
      if (path === "/health") return json(res, 200, { status: "ok", mode: cfg.mode });
      if (
        path === "/.well-known/oauth-protected-resource" ||
        path === "/.well-known/oauth-protected-resource/mcp"
      ) {
        return json(res, 200, protectedResourceMetadata(cfg.auth));
      }
      if (path !== "/mcp") return json(res, 404, { error: "not found" });

      let principal: Principal;
      try {
        principal = await cfg.verify(req.headers.authorization);
      } catch (e) {
        const msg = e instanceof AuthError ? e.message : "invalid token";
        return json(
          res,
          401,
          { error: msg },
          { "WWW-Authenticate": wwwAuthenticate(cfg.auth, msg) },
        );
      }

      const body = await readBody(req);
      if (!body.ok) return json(res, body.status, { error: body.error });

      const server = buildMcpServer(principal, cfg);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => transport.close().catch(() => {}));
      await server.connect(transport);
      await transport.handleRequest(req, res, body.body);
    } catch (e) {
      process.stderr.write(
        `[sera-account-mcp] request failed: ${e instanceof Error ? (e.stack ?? e.message) : e}\n`,
      );
      if (!res.headersSent) json(res, 500, { error: "internal error" });
    }
  });
}
