/**
 * Sera FX oracle for the reference rates on `/rates`. This is the staging host;
 * set ORACLE_API_URL to move to production without a code change.
 */
const DEFAULT_ORACLE_API_URL = "https://api-staging-oracle.sera.cx";

/** Unset or empty = default; "off" = no oracle, use Sera's own /fx/rate. */
function oracleUrl(raw: string | undefined): string | undefined {
  const value = raw?.trim() || DEFAULT_ORACLE_API_URL;
  if (value.toLowerCase() === "off") return undefined;
  if (!URL.canParse(value) || !/^https?:$/.test(new URL(value).protocol)) {
    throw new Error('ORACLE_API_URL must be an http(s) URL, or "off"');
  }
  return value;
}

export interface GatewayEnv {
  port: number;
  host: string;
  network: string;
  apiKey?: string;
  apiSecret?: string;
  mcpPath: string;
  oracleUrl?: string;
}

export function loadEnv(): GatewayEnv {
  const port = Number(process.env.PORT ?? 8787);
  if (!Number.isFinite(port) || port <= 0) throw new Error("PORT must be a positive integer");
  const mcpPath = process.env.SERA_MCP_PATH;
  if (!mcpPath) {
    throw new Error(
      "SERA_MCP_PATH must point to a built sera-mcp/dist/index.js. " +
        "In Docker the image bakes it at /opt/sera-mcp/dist/index.js; " +
        "for local dev see agents-gateway/README.md.",
    );
  }
  return {
    port,
    host: process.env.HOST ?? "0.0.0.0",
    network: process.env.SERA_NETWORK ?? "mainnet",
    apiKey: process.env.SERA_API_KEY || undefined,
    apiSecret: process.env.SERA_API_SECRET || undefined,
    mcpPath,
    oracleUrl: oracleUrl(process.env.ORACLE_API_URL),
  };
}
