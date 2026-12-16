import "server-only";
import { createRemoteJWKSet, jwtVerify } from "jose";

/**
 * Verifies the user's Privy access token, as mcp.sera.cx does. The chat
 * proxy only spends Claude tokens for signed-in Sera users, and forwards the
 * same token to mcp.sera.cx, which checks it again.
 */
const appId = process.env.PRIVY_APP_ID ?? process.env.NEXT_PUBLIC_PRIVY_APP_ID ?? "";
const jwks = appId
  ? createRemoteJWKSet(new URL(`https://auth.privy.io/api/v1/apps/${appId}/jwks.json`))
  : undefined;

export async function verifyPrivy(
  authorization: string | null,
): Promise<{ userId: string; token: string } | undefined> {
  if (!jwks || !authorization?.startsWith("Bearer ")) return undefined;
  const token = authorization.slice("Bearer ".length).trim();
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: "privy.io",
      audience: appId,
      algorithms: ["ES256"],
    });
    return typeof payload.sub === "string" && payload.sub
      ? { userId: payload.sub, token }
      : undefined;
  } catch {
    return undefined;
  }
}
