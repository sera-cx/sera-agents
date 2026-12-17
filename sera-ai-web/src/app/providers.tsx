"use client";

import { PrivyProvider } from "@privy-io/react-auth";
import { mainnet, sepolia } from "viem/chains";
import { NETWORK, PRIVY_APP_ID, PRIVY_CLIENT_ID } from "@/lib/config";
import { SessionProvider } from "@/lib/session";
import { TasksProvider } from "@/lib/tasks";

export function Providers({ children }: { children: React.ReactNode }) {
  if (!PRIVY_APP_ID) {
    return (
      <div className="setup-error">
        <h1>Missing NEXT_PUBLIC_PRIVY_APP_ID</h1>
        <p>
          Set it (and NEXT_PUBLIC_PRIVY_CLIENT_ID for this domain) before building. See
          sera-ai-web/README.md.
        </p>
      </div>
    );
  }
  return (
    <PrivyProvider
      appId={PRIVY_APP_ID}
      clientId={PRIVY_CLIENT_ID || undefined}
      config={{
        // Email, Google and Apple first: Sera's signer can only act for a Privy
        // embedded wallet, so these users get the full assistant. Wallet users
        // (MetaMask etc.) can chat, read and approve.
        loginMethodsAndOrder: {
          primary: ["email", "google", "apple"],
          overflow: ["metamask", "coinbase_wallet", "wallet_connect"],
        },
        appearance: {
          theme: "light",
          accentColor: "#00C853",
          landingHeader: "Sign in to Sera",
          loginMessage: "Same account as sera.cx",
          walletChainType: "ethereum-only",
        },
        embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" } },
        defaultChain: NETWORK === "mainnet" ? mainnet : sepolia,
        supportedChains: [NETWORK === "mainnet" ? mainnet : sepolia],
      }}
    >
      <SessionProvider>
        <TasksProvider>{children}</TasksProvider>
      </SessionProvider>
    </PrivyProvider>
  );
}
