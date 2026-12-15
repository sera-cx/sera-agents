import { mainnet, sepolia } from "viem/chains";

export type NetworkId = "sepolia" | "mainnet";

export const NETWORKS = {
  sepolia: {
    id: "sepolia",
    chain: sepolia,
    apiBase: "https://api-testnet.sera.cx/api/v1",
    rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
    explorer: "https://sepolia.etherscan.io",
  },
  mainnet: {
    id: "mainnet",
    chain: mainnet,
    apiBase: "https://api.sera.cx/api/v1",
    rpcUrl: "https://ethereum-rpc.publicnode.com",
    explorer: "https://etherscan.io",
  },
} as const;

export type Network = (typeof NETWORKS)[NetworkId];

/** Sepolia unless the deployment opts into mainnet with NEXT_PUBLIC_SERA_NETWORK=mainnet. */
export function defaultNetworkId(): NetworkId {
  const v = typeof process !== "undefined" ? process.env.NEXT_PUBLIC_SERA_NETWORK : undefined;
  return v === "mainnet" ? "mainnet" : "sepolia";
}
