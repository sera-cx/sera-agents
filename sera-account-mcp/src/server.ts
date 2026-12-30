/**
 * HTTP front for mcp.sera.cx: protected resource metadata, a health check, and
 * the Streamable HTTP MCP endpoint at /mcp behind a bearer token.
 */
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { type AppApiConfig, handleApp } from "./app-api.js";
import {
  type AuthConfig,
  AuthError,
  type Principal,
  protectedResourceMetadata,
  wwwAuthenticate,
} from "./auth.js";
import type { Account, Deps } from "./deps.js";
import { type OAuth, OAuthError } from "./oauth.js";
import { ToolError, toolsFor } from "./tools.js";

const MAX_BODY = 256 * 1024;

export interface ServerConfig {
  auth: AuthConfig;
  verify(authorization: string | undefined): Promise<Principal>;
  deps: Deps;
  /** "directory" registers only the tools connector directories allow. */
  mode: "full" | "directory";
  /** "Sign in with Sera". Omit to accept only Privy tokens (the Sera app's own assistant). */
  oauth?: {
    server: OAuth;
    /**
     * Verifies the user's Privy token on the consent decision. Must accept
     * Privy tokens only: a token this server issued must never approve a new grant.
     */
    verifyPrivy(authorization: string | undefined): Promise<Principal>;
    /** Origin of the Sera app's consent page, allowed by CORS on the consent endpoints. */
    connectOrigin: string;
    /** Looks up the user's Sera wallet (Privy embedded wallet) so tools can find it. */
    resolveAccount(userId: string): Promise<Account | undefined>;
  };
  /** The Sera app's own API under /app/* (Privy tokens only). Omit to turn it off. */
  app?: AppApiConfig;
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
          readOnlyHint: t.readOnly && !t.creates,
          destructiveHint: false,
          idempotentHint: t.readOnly && !t.creates,
          openWorldHint: !t.readOnly || t.creates === true,
        },
        ...(hasInput ? { inputSchema: t.shape } : {}),
      },
      async (args: unknown) => {
        try {
          if (!t.readOnly && !principal.scopes.includes("sera.pay")) {
            throw new ToolError(
              "This sign-in can only read. Sign in again and allow payments to use this tool.",
            );
          }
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

async function readRaw(req: IncomingMessage): Promise<string | { status: number; error: string }> {
  if (req.method !== "POST") return "";
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    total += (c as Buffer).length;
    if (total > MAX_BODY) return { status: 413, error: "request body too large" };
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseJson(raw: string): { ok: true; body: unknown } | { ok: false } {
  if (!raw) return { ok: true, body: undefined };
  try {
    return { ok: true, body: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

/** Form or JSON body as URLSearchParams (token and revoke endpoints accept form per RFC 6749). */
function formParams(req: IncomingMessage, raw: string): URLSearchParams {
  if ((req.headers["content-type"] ?? "").includes("application/json")) {
    const j = parseJson(raw);
    const out = new URLSearchParams();
    if (j.ok && j.body && typeof j.body === "object") {
      for (const [k, v] of Object.entries(j.body as Record<string, unknown>))
        if (typeof v === "string") out.set(k, v);
    }
    return out;
  }
  return new URLSearchParams(raw);
}

const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };

function oauthError(res: ServerResponse, e: OAuthError) {
  return json(res, e.status, { error: e.code, error_description: e.message }, NO_STORE);
}

export function createHttpServer(cfg: ServerConfig) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    try {
      if (path === "/health") return json(res, 200, { status: "ok", mode: cfg.mode });
      if (
        path === "/.well-known/oauth-protected-resource" ||
        path === "/.well-known/oauth-protected-resource/mcp"
      ) {
        return json(res, 200, protectedResourceMetadata(cfg.auth), {
          "Access-Control-Allow-Origin": "*",
        });
      }
      if (cfg.app && (path === "/app" || path.startsWith("/app/")))
        return await handleApp(cfg.app, cfg.deps, req, res, url);
      if (cfg.oauth && path !== "/mcp") return await handleOAuth(cfg.oauth, req, res, url);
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

      // A Sera app user's first call may come from the assistant before the app
      // registered them: look their wallet up once so tools can find it.
      if (cfg.app && !principal.clientId && !(await cfg.deps.store.account(principal.userId)))
        await cfg.app.resolveAccount(principal.userId).catch(() => undefined);

      const raw = await readRaw(req);
      if (typeof raw !== "string") return json(res, raw.status, { error: raw.error });
      const body = parseJson(raw);
      if (!body.ok) return json(res, 400, { error: "invalid JSON body" });

      const server = buildMcpServer(principal, cfg);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => transport.close().catch(() => {}));
      await server.connect(transport);
      await transport.handleRequest(req, res, body.body);
    } catch (e) {
      if (e instanceof OAuthError) return oauthError(res, e);
      process.stderr.write(
        `[sera-account-mcp] request failed: ${e instanceof Error ? (e.stack ?? e.message) : e}\n`,
      );
      if (!res.headersSent) json(res, 500, { error: "internal error" });
    }
  });
}

async function handleOAuth(
  o: NonNullable<ServerConfig["oauth"]>,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
) {
  const path = url.pathname;
  const method = req.method ?? "GET";
  const anyOrigin = { "Access-Control-Allow-Origin": "*" };
  const appOrigin = {
    "Access-Control-Allow-Origin": o.connectOrigin,
    "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "GET, POST",
    Vary: "Origin",
  };

  if (method === "OPTIONS") {
    res.writeHead(
      204,
      path.startsWith("/authorize/")
        ? appOrigin
        : {
            ...anyOrigin,
            "Access-Control-Allow-Headers": "content-type",
            "Access-Control-Allow-Methods": "GET, POST",
          },
    );
    return res.end();
  }
  if (
    method === "GET" &&
    (path === "/.well-known/oauth-authorization-server" ||
      path === "/.well-known/openid-configuration")
  ) {
    return json(res, 200, o.server.metadata(), anyOrigin);
  }
  if (method === "GET" && path === "/.well-known/jwks.json")
    return json(res, 200, o.server.jwks(), anyOrigin);

  if (method === "GET" && path === "/authorize") {
    try {
      const to = await o.server.authorize(url.searchParams);
      res.writeHead(302, { Location: to, ...NO_STORE });
      return res.end();
    } catch (e) {
      if (!(e instanceof OAuthError)) throw e;
      // Never redirect to an unverified redirect_uri: show the error instead.
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8", ...NO_STORE });
      return res.end(`Sign in with Sera: ${e.message}`);
    }
  }

  const requestMatch = /^\/authorize\/request\/([A-Za-z0-9_-]{20,64})$/.exec(path);
  if (method === "GET" && requestMatch) {
    try {
      return json(res, 200, await o.server.describeRequest(requestMatch[1]), {
        ...appOrigin,
        ...NO_STORE,
      });
    } catch (e) {
      if (e instanceof OAuthError)
        return json(res, e.status, { error: e.code, error_description: e.message }, appOrigin);
      throw e;
    }
  }

  const raw = await readRaw(req);
  if (typeof raw !== "string") return json(res, raw.status, { error: raw.error });

  if (method === "POST" && path === "/authorize/decision") {
    let user: Principal;
    try {
      user = await o.verifyPrivy(req.headers.authorization);
    } catch {
      return json(res, 401, { error: "sign in to the Sera app first" }, appOrigin);
    }
    const body = parseJson(raw);
    const b = (body.ok ? body.body : undefined) as
      | { request_id?: unknown; approve?: unknown }
      | undefined;
    if (!b || typeof b.request_id !== "string" || typeof b.approve !== "boolean") {
      return json(res, 400, { error: "request_id and approve are required" }, appOrigin);
    }
    try {
      if (b.approve) {
        const acct = await o.resolveAccount(user.userId);
        if (!acct)
          return json(
            res,
            409,
            { error: "No Sera wallet on this account yet. Open the Sera app once to create it." },
            appOrigin,
          );
      }
      return json(
        res,
        200,
        { redirect_to: await o.server.decide(b.request_id, user.userId, b.approve) },
        { ...appOrigin, ...NO_STORE },
      );
    } catch (e) {
      if (e instanceof OAuthError)
        return json(res, e.status, { error: e.code, error_description: e.message }, appOrigin);
      throw e;
    }
  }

  if (method === "POST" && path === "/register") {
    const body = parseJson(raw);
    if (!body.ok || !body.body || typeof body.body !== "object")
      return json(res, 400, { error: "invalid_client_metadata" }, anyOrigin);
    try {
      return json(res, 201, await o.server.register(body.body as Record<string, unknown>), {
        ...anyOrigin,
        ...NO_STORE,
      });
    } catch (e) {
      if (e instanceof OAuthError)
        return json(res, 400, { error: e.code, error_description: e.message }, anyOrigin);
      throw e;
    }
  }

  if (method === "POST" && path === "/token") {
    try {
      return json(res, 200, await o.server.tokenEndpoint(formParams(req, raw)), {
        ...anyOrigin,
        ...NO_STORE,
      });
    } catch (e) {
      if (e instanceof OAuthError)
        return json(
          res,
          e.status,
          { error: e.code, error_description: e.message },
          { ...anyOrigin, ...NO_STORE },
        );
      throw e;
    }
  }

  if (method === "POST" && path === "/revoke") {
    await o.server.revoke(formParams(req, raw));
    return json(res, 200, {}, anyOrigin);
  }

  return json(res, 404, { error: "not found" });
}
