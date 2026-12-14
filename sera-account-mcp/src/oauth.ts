/**
 * "Sign in with Sera": the OAuth 2.1 authorization server MCP clients use.
 *
 * mcp.sera.cx is both the authorization server and the protected resource,
 * which the MCP authorization spec allows. Clients register themselves
 * (RFC 7591), send the user to /authorize with PKCE (S256 only), and swap the
 * code for an access token at /token.
 *
 * The login and consent screen is in the Sera app (SERA_CONNECT_URL, e.g.
 * https://fx.sera.cx/connect), which already signs users in with Privy. The
 * app reads the request from /authorize/request/:id, shows who is asking and
 * for what, and posts the user's decision to /authorize/decision with the
 * user's Privy access token. This keeps login on a domain Privy already trusts
 * and keeps Privy's front-end SDK out of this service.
 *
 * Access tokens are ES256 JWTs signed by this server, one hour long, bound to
 * the /mcp resource. Refresh tokens are opaque, stored hashed, rotate on use,
 * and a reused one revokes the whole chain for that client and user.
 */
import { createHash, createPrivateKey, createPublicKey, randomBytes } from "node:crypto";
import { exportJWK, importPKCS8, type JWK, SignJWT } from "jose";
import type { Sql } from "./db.js";

export const SCOPES = ["sera.read", "sera.pay"] as const;
const CODE_TTL_MS = 5 * 60_000;
const REQUEST_TTL_MS = 10 * 60_000;
const ACCESS_TTL_S = 3600;
const REFRESH_TTL_MS = 30 * 24 * 3600_000;

export interface OAuthConfig {
  /** Issuer URL, e.g. https://mcp.sera.cx */
  issuer: string;
  /** The protected resource, e.g. https://mcp.sera.cx/mcp */
  resource: string;
  /** Where the Sera app shows login and consent, e.g. https://fx.sera.cx/connect */
  connectUrl: string;
  /** PKCS8 PEM of the ES256 key that signs access tokens. */
  signingKeyPem: string;
}

export class OAuthError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("base64url");
const token = (bytes = 32) => randomBytes(bytes).toString("base64url");

/** https anywhere, or http only on loopback (native and CLI clients). */
export function validRedirectUri(u: string): boolean {
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return false;
  }
  if (url.hash) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

export async function makeOAuth(cfg: OAuthConfig, sql: Sql) {
  const privateKey = await importPKCS8(cfg.signingKeyPem, "ES256");
  const kid = sha256(cfg.signingKeyPem).slice(0, 16);
  const publicJwk: JWK = {
    ...(await exportJWK(createPublicKey(createPrivateKey(cfg.signingKeyPem)))),
    kid,
    alg: "ES256",
    use: "sig",
  };

  function metadata() {
    return {
      issuer: cfg.issuer,
      authorization_endpoint: `${cfg.issuer}/authorize`,
      token_endpoint: `${cfg.issuer}/token`,
      registration_endpoint: `${cfg.issuer}/register`,
      revocation_endpoint: `${cfg.issuer}/revoke`,
      jwks_uri: `${cfg.issuer}/.well-known/jwks.json`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [...SCOPES],
      service_documentation: "https://agents.sera.cx/",
    };
  }

  async function register(body: Record<string, unknown>) {
    const uris = body.redirect_uris;
    if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10) {
      throw new OAuthError("invalid_redirect_uri", "redirect_uris must list 1 to 10 URIs");
    }
    for (const u of uris) {
      if (typeof u !== "string" || !validRedirectUri(u))
        throw new OAuthError("invalid_redirect_uri", `not allowed: ${String(u)}`);
    }
    if (body.token_endpoint_auth_method && body.token_endpoint_auth_method !== "none") {
      throw new OAuthError(
        "invalid_client_metadata",
        "only public clients (token_endpoint_auth_method none) are supported",
      );
    }
    const name =
      typeof body.client_name === "string" && body.client_name.trim()
        ? body.client_name.trim().slice(0, 80)
        : "Unnamed app";
    const clientId = `sera_${token(18)}`;
    const now = Date.now();
    await sql.query(
      `INSERT INTO oauth_clients (client_id, client_name, redirect_uris, created_at) VALUES ($1,$2,$3,$4)`,
      [clientId, name, uris, now],
    );
    return {
      client_id: clientId,
      client_id_issued_at: Math.floor(now / 1000),
      client_name: name,
      redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  async function client(clientId: string) {
    const { rows } = await sql.query(`SELECT * FROM oauth_clients WHERE client_id = $1`, [
      clientId,
    ]);
    const r = rows[0];
    return r
      ? {
          clientId: String(r.client_id),
          name: String(r.client_name),
          redirectUris: r.redirect_uris as string[],
        }
      : undefined;
  }

  function parseScope(s: string | null | undefined): string {
    const asked = (s ?? "sera.read sera.pay").split(/\s+/).filter(Boolean);
    for (const x of asked)
      if (!(SCOPES as readonly string[]).includes(x))
        throw new OAuthError("invalid_scope", `unknown scope ${x}`);
    return [...new Set(asked)].join(" ");
  }

  /**
   * GET /authorize. Errors before the redirect URI is trusted are shown, not
   * redirected (RFC 6749 4.1.2.1). Returns where to send the browser.
   */
  async function authorize(q: URLSearchParams): Promise<string> {
    const c = await client(q.get("client_id") ?? "");
    if (!c) throw new OAuthError("invalid_client", "unknown client_id");
    const redirectUri =
      q.get("redirect_uri") ?? (c.redirectUris.length === 1 ? c.redirectUris[0] : "");
    if (!c.redirectUris.includes(redirectUri))
      throw new OAuthError("invalid_request", "redirect_uri does not match the registered URIs");

    const back = (error: string, description: string) => {
      const u = new URL(redirectUri);
      u.searchParams.set("error", error);
      u.searchParams.set("error_description", description);
      const state = q.get("state");
      if (state) u.searchParams.set("state", state);
      u.searchParams.set("iss", cfg.issuer);
      return u.toString();
    };
    if (q.get("response_type") !== "code")
      return back("unsupported_response_type", "response_type must be code");
    const challenge = q.get("code_challenge");
    if (
      !challenge ||
      q.get("code_challenge_method") !== "S256" ||
      !/^[A-Za-z0-9_-]{43}$/.test(challenge)
    ) {
      return back("invalid_request", "PKCE with code_challenge_method S256 is required");
    }
    const resource = q.get("resource") ?? cfg.resource;
    if (resource !== cfg.resource)
      return back("invalid_target", `resource must be ${cfg.resource}`);
    let scope: string;
    try {
      scope = parseScope(q.get("scope"));
    } catch (e) {
      return back("invalid_scope", (e as Error).message);
    }

    const id = token(32);
    await sql.query(
      `INSERT INTO oauth_requests (id, client_id, redirect_uri, code_challenge, scope, state, resource, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        id,
        c.clientId,
        redirectUri,
        challenge,
        scope,
        q.get("state"),
        resource,
        Date.now() + REQUEST_TTL_MS,
      ],
    );
    const u = new URL(cfg.connectUrl);
    u.searchParams.set("request", id);
    return u.toString();
  }

  /** GET /authorize/request/:id — what the consent screen shows. */
  async function describeRequest(id: string) {
    const { rows } = await sql.query(
      `SELECT r.*, c.client_name FROM oauth_requests r JOIN oauth_clients c USING (client_id) WHERE r.id = $1 AND r.expires_at > $2`,
      [id, Date.now()],
    );
    const r = rows[0];
    if (!r)
      throw new OAuthError(
        "invalid_request",
        "this sign-in request has expired; start again from the app",
        404,
      );
    return {
      client_name: String(r.client_name),
      redirect_host: new URL(String(r.redirect_uri)).host,
      scopes: String(r.scope).split(" "),
      verified: false,
    };
  }

  /** POST /authorize/decision — the user's choice, from the Sera app. Returns the redirect. */
  async function decide(id: string, userId: string, approve: boolean): Promise<string> {
    const r = await sql.transaction(async (tx) => {
      const { rows } = await tx.query(`DELETE FROM oauth_requests WHERE id = $1 RETURNING *`, [id]);
      const row = rows[0];
      if (!row || Number(row.expires_at) <= Date.now()) {
        throw new OAuthError(
          "invalid_request",
          "this sign-in request has expired; start again from the app",
          404,
        );
      }
      if (!approve) return { row, code: undefined };
      const code = token(32);
      await tx.query(
        `INSERT INTO oauth_codes (code_hash, client_id, redirect_uri, code_challenge, scope, resource, user_id, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          sha256(code),
          row.client_id,
          row.redirect_uri,
          row.code_challenge,
          row.scope,
          row.resource,
          userId,
          Date.now() + CODE_TTL_MS,
        ],
      );
      return { row, code };
    });
    const u = new URL(String(r.row.redirect_uri));
    if (r.code) u.searchParams.set("code", r.code);
    else {
      u.searchParams.set("error", "access_denied");
      u.searchParams.set("error_description", "The user declined.");
    }
    if (r.row.state) u.searchParams.set("state", String(r.row.state));
    u.searchParams.set("iss", cfg.issuer);
    return u.toString();
  }

  async function accessToken(userId: string, clientId: string, scope: string) {
    return new SignJWT({ scope, client_id: clientId })
      .setProtectedHeader({ alg: "ES256", kid, typ: "at+jwt" })
      .setIssuer(cfg.issuer)
      .setAudience(cfg.resource)
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_TTL_S}s`)
      .setJti(token(16))
      .sign(privateKey);
  }

  async function issueRefresh(
    tx: Sql,
    clientId: string,
    userId: string,
    scope: string,
    resource: string,
  ) {
    const rt = token(32);
    await tx.query(
      `INSERT INTO oauth_refresh_tokens (token_hash, client_id, user_id, scope, resource, expires_at) VALUES ($1,$2,$3,$4,$5,$6)`,
      [sha256(rt), clientId, userId, scope, resource, Date.now() + REFRESH_TTL_MS],
    );
    return rt;
  }

  /** POST /token */
  async function tokenEndpoint(form: URLSearchParams) {
    const grant = form.get("grant_type");
    const clientId = form.get("client_id") ?? "";
    if (!(await client(clientId))) throw new OAuthError("invalid_client", "unknown client_id", 401);

    if (grant === "authorization_code") {
      const code = form.get("code") ?? "";
      const verifier = form.get("code_verifier") ?? "";
      return sql.transaction(async (tx) => {
        const { rows } = await tx.query(
          `UPDATE oauth_codes SET used = true WHERE code_hash = $1 AND used = false RETURNING *`,
          [sha256(code)],
        );
        const c = rows[0];
        if (!c || Number(c.expires_at) <= Date.now())
          throw new OAuthError("invalid_grant", "code is invalid, used or expired");
        if (c.client_id !== clientId)
          throw new OAuthError("invalid_grant", "code was issued to another client");
        if ((form.get("redirect_uri") ?? c.redirect_uri) !== c.redirect_uri)
          throw new OAuthError("invalid_grant", "redirect_uri mismatch");
        if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || sha256(verifier) !== c.code_challenge) {
          throw new OAuthError("invalid_grant", "PKCE verification failed");
        }
        const resource = form.get("resource") ?? String(c.resource);
        if (resource !== c.resource) throw new OAuthError("invalid_target", "resource mismatch");
        const scope = String(c.scope);
        return {
          access_token: await accessToken(String(c.user_id), clientId, scope),
          token_type: "Bearer",
          expires_in: ACCESS_TTL_S,
          refresh_token: await issueRefresh(
            tx,
            clientId,
            String(c.user_id),
            scope,
            String(c.resource),
          ),
          scope,
        };
      });
    }

    if (grant === "refresh_token") {
      const rt = form.get("refresh_token") ?? "";
      const out = await sql.transaction(async (tx) => {
        const { rows } = await tx.query(
          `SELECT * FROM oauth_refresh_tokens WHERE token_hash = $1`,
          [sha256(rt)],
        );
        const r = rows[0];
        if (!r || r.client_id !== clientId)
          throw new OAuthError("invalid_grant", "refresh token is invalid");
        if (r.revoked) {
          // Reuse of a rotated token: assume theft and end every session for this
          // client and user. Return instead of throwing so this commits.
          await tx.query(
            `UPDATE oauth_refresh_tokens SET revoked = true WHERE client_id = $1 AND user_id = $2`,
            [r.client_id, r.user_id],
          );
          return undefined;
        }
        if (Number(r.expires_at) <= Date.now())
          throw new OAuthError("invalid_grant", "refresh token expired");
        await tx.query(`UPDATE oauth_refresh_tokens SET revoked = true WHERE token_hash = $1`, [
          sha256(rt),
        ]);
        const scope = form.get("scope") ? parseScope(form.get("scope")) : String(r.scope);
        const granted = String(r.scope).split(" ");
        if (scope.split(" ").some((s) => !granted.includes(s)))
          throw new OAuthError("invalid_scope", "cannot widen scope on refresh");
        return {
          access_token: await accessToken(String(r.user_id), clientId, scope),
          token_type: "Bearer",
          expires_in: ACCESS_TTL_S,
          refresh_token: await issueRefresh(
            tx,
            clientId,
            String(r.user_id),
            scope,
            String(r.resource),
          ),
          scope,
        };
      });
      if (!out)
        throw new OAuthError("invalid_grant", "refresh token was already used; sign in again");
      return out;
    }

    throw new OAuthError(
      "unsupported_grant_type",
      "grant_type must be authorization_code or refresh_token",
    );
  }

  /** POST /revoke (RFC 7009). Always succeeds. */
  async function revoke(form: URLSearchParams) {
    const t = form.get("token");
    if (t)
      await sql.query(`UPDATE oauth_refresh_tokens SET revoked = true WHERE token_hash = $1`, [
        sha256(t),
      ]);
  }

  return {
    metadata,
    jwks: () => ({ keys: [publicJwk] }),
    publicJwk,
    register,
    authorize,
    describeRequest,
    decide,
    tokenEndpoint,
    revoke,
  };
}

export type OAuth = Awaited<ReturnType<typeof makeOAuth>>;
