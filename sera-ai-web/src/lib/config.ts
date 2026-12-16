/** Public configuration, baked into the browser bundle at build time. */
export type SeraNetwork = "sepolia" | "mainnet";

export const NETWORK: SeraNetwork =
  process.env.NEXT_PUBLIC_SERA_NETWORK === "mainnet" ? "mainnet" : "sepolia";

export const SERA_API_URL =
  process.env.NEXT_PUBLIC_SERA_API_URL ??
  (NETWORK === "mainnet" ? "https://api.sera.cx/api/v1" : "https://api-testnet.sera.cx/api/v1");

/** mcp.sera.cx: the Sera app API (/app/*) lives on the same host as the MCP. */
export const ACCOUNT_API_URL = (
  process.env.NEXT_PUBLIC_SERA_ACCOUNT_URL ?? "https://mcp.sera.cx"
).replace(/\/$/, "");

export const RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL ??
  (NETWORK === "mainnet"
    ? "https://ethereum-rpc.publicnode.com"
    : "https://ethereum-sepolia-rpc.publicnode.com");

export const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID ?? "";
export const PRIVY_CLIENT_ID = process.env.NEXT_PUBLIC_PRIVY_CLIENT_ID ?? "";

/** Where same-token sends and order flows that ai.sera.cx does not run yet are finished. */
export const SERA_WEB_URL = process.env.NEXT_PUBLIC_SERA_WEB_URL ?? "https://fx.sera.cx";

export const EXPLORER_URL =
  NETWORK === "mainnet" ? "https://etherscan.io" : "https://sepolia.etherscan.io";
