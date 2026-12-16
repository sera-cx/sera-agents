"use client";
// React layer shared by every starter app.
//
// Wallet modes, picked once on load:
//   embedded  the app runs inside the Sera mobile app, which injects an
//             EIP-1193 provider for the user's Sera wallet. No connect step.
//   privy     a normal browser with NEXT_PUBLIC_PRIVY_APP_ID set: Sera sign-in
//             (same Privy app as the Sera wallet).
//   demo      neither: real Sera quotes for a sample wallet, payments simulated.
import { PrivyProvider, usePrivy, useWallets } from "@privy-io/react-auth";
import {
  createContext,
  Fragment,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { type Address, createWalletClient, custom, type EIP1193Provider, erc20Abi } from "viem";
import { SeraClient, type SeraToken, type SwapQuote } from "./api";
import { defaultNetworkId, NETWORKS, type Network } from "./config";
import {
  type PayRequest,
  type PayResult,
  type PayStep,
  pay,
  quoteForOutput,
  type Signer,
} from "./pay";
import { defaultRegion, detectRegion, REGIONS, type Region } from "./region";

export type WalletMode = "embedded" | "privy" | "demo";

export const DEMO_ADDRESS = "0x5e4a000000000000000000000000000000005e4a" as Address;

interface SeraCtx {
  network: Network;
  client: SeraClient;
  mode: WalletMode;
  ready: boolean;
  address: Address | null;
  signer: Signer | null;
  login: () => void;
  logout: () => void;
  tokens: SeraToken[];
  region: Region;
}

const Ctx = createContext<SeraCtx | null>(null);

export function useSera(): SeraCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useSera must be used inside <SeraProvider>");
  return c;
}

declare global {
  interface Window {
    /** Set by the Sera mobile app's web view before the page loads. */
    __SERA_HOST__?: { network?: "sepolia" | "mainnet" };
  }
}

/** The injected EIP-1193 provider, if any (the Sera app sets `isSera`). */
function injected(): (EIP1193Provider & { isSera?: boolean }) | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { ethereum?: EIP1193Provider & { isSera?: boolean } }).ethereum;
}

function detectMode(): WalletMode {
  if (typeof window === "undefined") return "demo";
  const q = new URLSearchParams(window.location.search);
  if (q.get("demo") === "1") return "demo";
  const eth = injected();
  if (eth && (window.__SERA_HOST__ || eth.isSera || q.get("embed") === "1")) {
    return "embedded";
  }
  return process.env.NEXT_PUBLIC_PRIVY_APP_ID ? "privy" : "demo";
}

export function signerFromProvider(
  provider: EIP1193Provider,
  address: Address,
  network: Network,
): Signer {
  const wallet = createWalletClient({
    account: address,
    chain: network.chain,
    transport: custom(provider),
  });
  return {
    address,
    signTypedData: (p) =>
      (wallet.signTypedData as (a: unknown) => Promise<`0x${string}`>)({
        account: address,
        domain: p.domain,
        types: p.types,
        primaryType: p.primaryType,
        message: p.message,
      }),
    writeErc20: (token, fn, to, amount) =>
      wallet.writeContract({
        account: address,
        chain: network.chain,
        address: token,
        abi: erc20Abi,
        functionName: fn,
        args: [to, amount],
      }),
  };
}

async function ensureChain(provider: EIP1193Provider, network: Network) {
  const hex = `0x${network.chain.id.toString(16)}` as const;
  try {
    const current = await provider.request({ method: "eth_chainId" });
    if (current !== hex) {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
    }
  } catch {
    // The host wallet may pin the chain itself; signing still names the chain.
  }
}

function useTokens(client: SeraClient) {
  const [tokens, setTokens] = useState<SeraToken[]>([]);
  useEffect(() => {
    let live = true;
    client
      .tokens()
      .then((t) => live && setTokens(t))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [client]);
  return tokens;
}

export function SeraProvider({ children: inner }: { children: ReactNode }) {
  const [mode, setMode] = useState<WalletMode | null>(null);
  useEffect(() => setMode(detectMode()), []);
  const network = useMemo(() => {
    const host = typeof window !== "undefined" ? window.__SERA_HOST__?.network : undefined;
    return NETWORKS[host ?? defaultNetworkId()];
  }, []);
  const client = useMemo(() => new SeraClient(network), [network]);
  const tokens = useTokens(client);
  const [regionId, setRegionId] = useState(defaultRegion());
  useEffect(() => setRegionId(detectRegion()), []);
  const base = { network, client, tokens, region: REGIONS[regionId] };
  // Remount the app when the region resolves so regional defaults apply.
  const children = <Fragment key={regionId}>{inner}</Fragment>;

  if (mode === null) {
    return (
      <Ctx.Provider
        value={{
          ...base,
          mode: "demo",
          ready: false,
          address: null,
          signer: null,
          login() {},
          logout() {},
        }}
      >
        {children}
      </Ctx.Provider>
    );
  }
  if (mode === "embedded") return <Embedded base={base}>{children}</Embedded>;
  if (mode === "privy") {
    return (
      <PrivyProvider
        appId={process.env.NEXT_PUBLIC_PRIVY_APP_ID as string}
        config={{
          defaultChain: network.chain,
          supportedChains: [network.chain],
          embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" } },
          appearance: { theme: "light", accentColor: "#00C853" },
        }}
      >
        <PrivyBridge base={base}>{children}</PrivyBridge>
      </PrivyProvider>
    );
  }
  return (
    <Ctx.Provider
      value={{
        ...base,
        mode: "demo",
        ready: true,
        address: DEMO_ADDRESS,
        signer: null,
        login() {},
        logout() {},
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

type Base = Pick<SeraCtx, "network" | "client" | "tokens" | "region">;

function Embedded({ base, children }: { base: Base; children: ReactNode }) {
  const [address, setAddress] = useState<Address | null>(null);
  const provider = injected();
  const connect = useCallback(async () => {
    if (!provider) return;
    let accts = (await provider.request({ method: "eth_accounts" })) as Address[];
    if (!accts.length)
      accts = (await provider.request({ method: "eth_requestAccounts" })) as Address[];
    await ensureChain(provider, base.network);
    setAddress(accts[0] ?? null);
  }, [provider, base.network]);
  useEffect(() => {
    connect().catch(() => {});
  }, [connect]);
  const signer = useMemo(
    () => (provider && address ? signerFromProvider(provider, address, base.network) : null),
    [provider, address, base.network],
  );
  return (
    <Ctx.Provider
      value={{
        ...base,
        mode: "embedded",
        ready: true,
        address,
        signer,
        login: () => void connect(),
        logout() {},
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

function PrivyBridge({ base, children }: { base: Base; children: ReactNode }) {
  const { ready, authenticated, login, logout } = usePrivy();
  const { wallets } = useWallets();
  const wallet = authenticated ? wallets[0] : undefined;
  const [signer, setSigner] = useState<Signer | null>(null);
  useEffect(() => {
    let live = true;
    if (!wallet) {
      setSigner(null);
      return;
    }
    (async () => {
      await wallet.switchChain(base.network.chain.id).catch(() => {});
      const provider = (await wallet.getEthereumProvider()) as EIP1193Provider;
      if (live) setSigner(signerFromProvider(provider, wallet.address as Address, base.network));
    })();
    return () => {
      live = false;
    };
  }, [wallet, base.network]);
  return (
    <Ctx.Provider
      value={{
        ...base,
        mode: "privy",
        ready,
        address: (wallet?.address as Address) ?? null,
        signer,
        login,
        logout,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

/** Quote → confirm → pay, with demo mode simulating the signing steps. */
export function usePayment() {
  const { network, client, signer, mode, address } = useSera();
  const [step, setStep] = useState<PayStep | null>(null);
  const [error, setError] = useState<string | null>(null);

  const quote = useCallback(
    async (req: PayRequest): Promise<SwapQuote | null> => {
      if (req.from.address.toLowerCase() === req.to.address.toLowerCase()) return null;
      return quoteForOutput(client, { ...req, owner: address ?? DEMO_ADDRESS });
    },
    [client, address],
  );

  const run = useCallback(
    async (req: PayRequest, q?: SwapQuote | null): Promise<PayResult | null> => {
      setError(null);
      try {
        if (mode === "demo") {
          const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
          const quoteNow = q ?? (await quote(req));
          if (quoteNow?.permit?.permit_required) {
            setStep({ kind: "permit" });
            await sleep(700);
          }
          setStep({ kind: "sign" });
          await sleep(900);
          setStep({ kind: "submitting" });
          await sleep(700);
          const result: PayResult = {
            via: quoteNow ? "sera-intent" : "transfer",
            tradeId: "demo",
            amountIn: quoteNow ? BigInt(quoteNow.route_params.maxInputAmount) : req.amountOut,
            amountOut: req.amountOut,
          };
          setStep({ kind: "done", result });
          return result;
        }
        if (!signer) throw new Error("Sign in to your Sera wallet first");
        return await pay(network, signer, req, setStep, { quote: q ?? undefined });
      } catch (e) {
        setStep(null);
        setError(friendlyError(e));
        return null;
      }
    },
    [mode, signer, network, quote],
  );

  return {
    quote,
    run,
    step,
    error,
    reset: () => {
      setStep(null);
      setError(null);
    },
  };
}

export function friendlyError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/user rejected|denied|rejected the request/i.test(msg))
    return "You cancelled in your wallet.";
  if (/no liquidity/i.test(msg)) return "Sera has no liquidity for this pair right now.";
  if (/insufficient/i.test(msg)) return "Not enough balance for this payment.";
  return msg.length > 160 ? `${msg.slice(0, 160)}…` : msg;
}

export function stepLabel(s: PayStep | null): string {
  switch (s?.kind) {
    case "quoting":
      return "Getting the best rate";
    case "quoted":
      return "Rate locked";
    case "permit":
      return "Approve spending in your wallet";
    case "approve":
      return "Approving token";
    case "sign":
      return "Confirm the payment in your wallet";
    case "submitting":
      return "Sending through Sera";
    case "transfer":
      return "Sending";
    case "done":
      return "Paid";
    default:
      return "";
  }
}

export * from "./batch";
export * from "./share";
export * from "./ui";
