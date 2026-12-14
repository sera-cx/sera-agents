/**
 * Sign-in for mcp.sera.cx.
 *
 * This server is an OAuth 2.1 protected resource, as the MCP authorization spec
 * requires. It accepts a bearer token, verifies it, and maps it to a Sera user.
 *
 * Accepted tokens: Privy access tokens for the Sera app (ES256 JWT, issuer
 * "privy.io", audience = the Privy app id, subject = the user's Privy DID). The
 * Sera app's own assistant already holds one. Third-party MCP clients (Claude,
 * ChatGPT, Cursor) get one through the "Sign in with Sera" authorization server
 * listed in the protected resource metadata. That server is a thin OAuth front
 * for Privy login and is not part of this package yet.
 */
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";

export interface AuthConfig {
  privyAppId: string;
  /** Defaults to Privy's JWKS for the app. */
  jwksUrl?: string;
  /** Overrides the JWKS (tests, or a pinned verification key). */
  keySet?: JWTVerifyGetKey;
  /** Public URL of this resource, e.g. https://mcp.sera.cx/mcp */
  resourceUrl: string;
  /** OAuth authorization servers MCP clients should use, e.g. https://auth.sera.cx */
  authorizationServers: string[];
}

export interface Principal {
  userId: string;
  sessionId?: string;
}

export class AuthError extends Error {}

export function makeVerifier(cfg: AuthConfig) {
  const keys =
    cfg.keySet ??
    createRemoteJWKSet(
      new URL(cfg.jwksUrl ?? `https://auth.privy.io/api/v1/apps/${cfg.privyAppId}/jwks.json`),
    );

  return async function verify(authorization: string | undefined): Promise<Principal> {
    if (!authorization?.startsWith("Bearer ")) throw new AuthError("missing bearer token");
    const token = authorization.slice("Bearer ".length).trim();
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer: "privy.io",
        audience: cfg.privyAppId,
        algorithms: ["ES256"],
      });
      if (typeof payload.sub !== "string" || !payload.sub)
        throw new AuthError("token has no subject");
      return {
        userId: payload.sub,
        sessionId: typeof payload.sid === "string" ? payload.sid : undefined,
      };
    } catch (e) {
      if (e instanceof AuthError) throw e;
      throw new AuthError("invalid token");
    }
  };
}

/** RFC 9728 protected resource metadata, served at /.well-known/oauth-protected-resource */
export function protectedResourceMetadata(cfg: AuthConfig) {
  return {
    resource: cfg.resourceUrl,
    authorization_servers: cfg.authorizationServers,
    bearer_methods_supported: ["header"],
    scopes_supported: ["sera.read", "sera.pay"],
    resource_name: "Sera",
    resource_documentation: "https://agents.sera.cx/",
  };
}

/** The WWW-Authenticate header for a 401, pointing clients at the metadata. */
export function wwwAuthenticate(cfg: AuthConfig, error?: string) {
  const metaUrl = new URL("/.well-known/oauth-protected-resource", cfg.resourceUrl).toString();
  return `Bearer resource_metadata="${metaUrl}"${error ? `, error="invalid_token", error_description="${error}"` : ""}`;
}
