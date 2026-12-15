import { createHash, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { validRedirectUri } from "../src/oauth.js";
import { CONNECT, callJson, closeAll, mcpClient, privyToken, start } from "./helpers.js";

afterEach(closeAll);

const REDIRECT = "http://127.0.0.1:33418/callback";
const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};

async function register(base: string, redirect = REDIRECT) {
  const r = await fetch(`${base}/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Claude", redirect_uris: [redirect] }),
  });
  return { status: r.status, body: (await r.json()) as { client_id: string; error?: string } };
}

async function authorize(
  base: string,
  clientId: string,
  challenge: string,
  extra: Record<string, string> = {},
) {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "xyz",
    scope: "sera.read sera.pay",
    resource: "http://mcp.test/mcp",
    ...extra,
  });
  return fetch(`${base}/authorize?${q}`, { redirect: "manual" });
}

async function signIn(base: string, opts: { scope?: string } = {}) {
  const { body: client } = await register(base);
  const { verifier, challenge } = pkce();
  const auth = await authorize(
    base,
    client.client_id,
    challenge,
    opts.scope ? { scope: opts.scope } : {},
  );
  const requestId = new URL(auth.headers.get("location") ?? "").searchParams.get("request") ?? "";
  const decision = await fetch(`${base}/authorize/decision`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${await privyToken()}` },
    body: JSON.stringify({ request_id: requestId, approve: true }),
  });
  const redirectTo = new URL(((await decision.json()) as { redirect_to: string }).redirect_to);
  const code = redirectTo.searchParams.get("code") ?? "";
  const tok = await fetch(`${base}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      client_id: client.client_id,
      redirect_uri: REDIRECT,
    }),
  });
  return {
    client,
    requestId,
    redirectTo,
    code,
    verifier,
    tokenStatus: tok.status,
    tokens: (await tok.json()) as Record<string, string>,
  };
}

describe("Sign in with Sera", () => {
  it("publishes authorization server metadata", async () => {
    const { base } = await start();
    const m = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
    expect(m).toMatchObject({
      issuer: "http://mcp.test",
      registration_endpoint: "http://mcp.test/register",
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });
    expect(
      ((await (await fetch(`${base}/.well-known/jwks.json`)).json()) as { keys: unknown[] }).keys,
    ).toHaveLength(1);
  });

  it("runs the whole flow and the token works on /mcp", async () => {
    const { base } = await start();
    const s = await signIn(base);
    expect(s.redirectTo.origin + s.redirectTo.pathname).toBe(REDIRECT);
    expect(s.redirectTo.searchParams.get("state")).toBe("xyz");
    expect(s.redirectTo.searchParams.get("iss")).toBe("http://mcp.test");
    expect(s.tokenStatus).toBe(200);
    expect(s.tokens).toMatchObject({ token_type: "Bearer", scope: "sera.read sera.pay" });
    const c = await mcpClient(base, s.tokens.access_token);
    expect((await callJson(c, "get_balances")).body.wallet).toBeTruthy();
  });

  it("sends the browser to the Sera app and describes the request there", async () => {
    const { base } = await start();
    const { body: client } = await register(base);
    const r = await authorize(base, client.client_id, pkce().challenge);
    expect(r.status).toBe(302);
    const loc = new URL(r.headers.get("location") ?? "");
    expect(loc.origin + loc.pathname).toBe(CONNECT);
    const d = await fetch(`${base}/authorize/request/${loc.searchParams.get("request")}`);
    expect(d.headers.get("access-control-allow-origin")).toBe("https://fx.test");
    expect(await d.json()).toEqual({
      client_name: "Claude",
      redirect_host: "127.0.0.1:33418",
      scopes: ["sera.read", "sera.pay"],
      verified: false,
    });
  });

  it("refuses codes twice, wrong verifiers and other clients", async () => {
    const { base } = await start();
    const s = await signIn(base);
    const again = await fetch(`${base}/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: s.code,
        code_verifier: s.verifier,
        client_id: s.client.client_id,
      }),
    });
    expect(again.status).toBe(400);
    expect(((await again.json()) as { error: string }).error).toBe("invalid_grant");

    const t = await signIn(base);
    expect(t.tokenStatus).toBe(200);
    const { body: other } = await register(base);
    const { challenge } = pkce();
    const auth = await authorize(base, other.client_id, challenge);
    const requestId = new URL(auth.headers.get("location") ?? "").searchParams.get("request") ?? "";
    const dec = await fetch(`${base}/authorize/decision`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${await privyToken()}`,
      },
      body: JSON.stringify({ request_id: requestId, approve: true }),
    });
    const code =
      new URL(((await dec.json()) as { redirect_to: string }).redirect_to).searchParams.get(
        "code",
      ) ?? "";
    const wrong = await fetch(`${base}/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: pkce().verifier,
        client_id: other.client_id,
      }),
    });
    expect(((await wrong.json()) as { error_description: string }).error_description).toMatch(
      /PKCE/,
    );
  });

  it("rotates refresh tokens and ends the session when an old one is reused", async () => {
    const { base } = await start();
    const s = await signIn(base);
    const refresh = (rt: string) =>
      fetch(`${base}/token`, {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: rt,
          client_id: s.client.client_id,
        }),
      });
    const r1 = await refresh(s.tokens.refresh_token);
    expect(r1.status).toBe(200);
    const next = ((await r1.json()) as { refresh_token: string }).refresh_token;
    expect(next).not.toBe(s.tokens.refresh_token);
    expect((await refresh(s.tokens.refresh_token)).status).toBe(400);
    expect((await refresh(next)).status).toBe(400);
  });

  it("only accepts the user's Privy token on the consent decision, never a Sera token", async () => {
    const { base } = await start();
    const s = await signIn(base);
    const { body: client } = await register(base);
    const auth = await authorize(base, client.client_id, pkce().challenge);
    const requestId = new URL(auth.headers.get("location") ?? "").searchParams.get("request") ?? "";
    const dec = await fetch(`${base}/authorize/decision`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${s.tokens.access_token}`,
      },
      body: JSON.stringify({ request_id: requestId, approve: true }),
    });
    expect(dec.status).toBe(401);
  });

  it("lets the user decline", async () => {
    const { base } = await start();
    const { body: client } = await register(base);
    const auth = await authorize(base, client.client_id, pkce().challenge);
    const requestId = new URL(auth.headers.get("location") ?? "").searchParams.get("request") ?? "";
    const dec = await fetch(`${base}/authorize/decision`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${await privyToken()}`,
      },
      body: JSON.stringify({ request_id: requestId, approve: false }),
    });
    const to = new URL(((await dec.json()) as { redirect_to: string }).redirect_to);
    expect(to.searchParams.get("error")).toBe("access_denied");
    expect(to.searchParams.get("code")).toBeNull();
  });

  it("a read-only sign-in cannot use payment tools", async () => {
    const { base } = await start();
    const s = await signIn(base, { scope: "sera.read" });
    const c = await mcpClient(base, s.tokens.access_token);
    const r = await callJson(c, "send", { to: "Mum", amount: "1", token: "USDC" });
    expect(r.isError).toBe(true);
    expect(r.body).toMatch(/can only read/);
    expect((await callJson(c, "get_balances")).isError).toBe(false);
  });

  it("rejects bad registrations and never redirects to an unregistered URI", async () => {
    const { base } = await start();
    expect((await register(base, "http://evil.example/cb")).status).toBe(400);
    const { body: client } = await register(base);
    const r = await authorize(base, client.client_id, pkce().challenge, {
      redirect_uri: "https://evil.example/cb",
    });
    expect(r.status).toBe(400);
    expect(r.headers.get("location")).toBeNull();
    const noPkce = await authorize(base, client.client_id, "short");
    expect(new URL(noPkce.headers.get("location") ?? "").searchParams.get("error")).toBe(
      "invalid_request",
    );
  });

  it("allows https anywhere and http only on loopback", () => {
    expect(validRedirectUri("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(validRedirectUri("http://localhost:6274/cb")).toBe(true);
    expect(validRedirectUri("http://example.com/cb")).toBe(false);
    expect(validRedirectUri("https://x.com/cb#frag")).toBe(false);
    expect(validRedirectUri("javascript:alert(1)")).toBe(false);
  });
});
