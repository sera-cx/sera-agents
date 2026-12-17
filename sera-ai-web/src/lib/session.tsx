"use client";

/**
 * The signed-in Sera user: Privy session, their Sera wallet (registered on
 * mcp.sera.cx on first sign-in), and what is waiting for them.
 */
import { usePrivy, useWallets } from "@privy-io/react-auth";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type Address, createWalletClient, custom } from "viem";
import { type Account, ApiError, accountApi, type Pending, type QueuedPayment } from "./account";
import { chain } from "./sera";

interface Session {
  ready: boolean;
  authenticated: boolean;
  login(): void;
  logout(): Promise<void>;
  email?: string;
  account?: Account;
  accountError?: string;
  token(): Promise<string>;
  pending: Pending[];
  queued: QueuedPayment[];
  refreshActivity(): Promise<void>;
  signTypedData(args: {
    domain: Record<string, unknown>;
    types: Record<string, ReadonlyArray<{ name: string; type: string }>>;
    primaryType: string;
    message: Record<string, unknown>;
    title?: string;
  }): Promise<`0x${string}`>;
}

const Ctx = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}

/** BigInts become decimal strings: Privy's preview JSON.stringifies the message. */
function plain(v: unknown): unknown {
  if (typeof v === "bigint") return v.toString();
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const privy = usePrivy();
  const { wallets } = useWallets();
  const [account, setAccount] = useState<Account>();
  const [accountError, setAccountError] = useState<string>();
  const [pending, setPending] = useState<Pending[]>([]);
  const [queued, setQueued] = useState<QueuedPayment[]>([]);
  const registering = useRef(false);

  const token = useCallback(async () => {
    const t = await privy.getAccessToken();
    if (!t) throw new ApiError(401, "Sign in again.");
    return t;
  }, [privy]);

  // Register the Sera wallet once per sign-in. Privy may still be creating the
  // embedded wallet, so retry a few times on 409.
  useEffect(() => {
    if (!privy.ready || !privy.authenticated || account || registering.current) return;
    registering.current = true;
    (async () => {
      for (let i = 0; i < 6; i++) {
        try {
          // The server looks the wallet up with Privy; it uses this address only on a local dev server.
          setAccount(await accountApi.register(await token(), privy.user?.wallet?.address));
          setAccountError(undefined);
          return;
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 409) || i === 5) {
            setAccountError(e instanceof Error ? e.message : "Couldn't reach Sera.");
            return;
          }
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    })().finally(() => {
      registering.current = false;
    });
  }, [privy.ready, privy.authenticated, privy.user?.wallet?.address, account, token]);

  useEffect(() => {
    if (!privy.authenticated) {
      setAccount(undefined);
      setPending([]);
      setQueued([]);
    }
  }, [privy.authenticated]);

  const refreshActivity = useCallback(async () => {
    if (!account) return;
    try {
      const t = await token();
      const [p, q] = await Promise.all([accountApi.pending(t), accountApi.payments(t, "queued")]);
      setPending(p);
      setQueued(q);
    } catch {
      // Keep the last list; the next poll tries again.
    }
  }, [account, token]);

  useEffect(() => {
    if (!account) return;
    void refreshActivity();
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void refreshActivity();
    }, 15_000);
    return () => clearInterval(id);
  }, [account, refreshActivity]);

  const signTypedData = useCallback<Session["signTypedData"]>(
    async ({ domain, types, primaryType, message, title }) => {
      if (!account) throw new Error("No Sera wallet yet.");
      const wallet = wallets.find(
        (w) => w.address.toLowerCase() === account.wallet_address.toLowerCase(),
      );
      if (!wallet)
        throw new Error("Your Sera wallet isn't connected in this browser. Sign in again.");
      if (wallet.walletClientType === "privy") {
        const r = (await privy.signTypedData(
          { domain, types, primaryType, message: plain(message) } as Parameters<
            typeof privy.signTypedData
          >[0],
          { uiOptions: { title: title ?? "Approve with Sera", buttonText: "Approve" } },
        )) as { signature: `0x${string}` } | `0x${string}`;
        return typeof r === "string" ? r : r.signature;
      }
      const provider = await wallet.getEthereumProvider();
      await wallet.switchChain(chain.id).catch(() => {});
      const client = createWalletClient({
        account: wallet.address as Address,
        chain,
        transport: custom(provider),
      });
      // Types and primaryType are only known at runtime here, so viem's generics can't check them.
      const sign = client.signTypedData as (
        args: Record<string, unknown>,
      ) => Promise<`0x${string}`>;
      return sign({ account: wallet.address as Address, domain, types, primaryType, message });
    },
    [account, wallets, privy],
  );

  const value = useMemo<Session>(
    () => ({
      ready: privy.ready,
      authenticated: privy.authenticated,
      login: privy.login,
      logout: privy.logout,
      email: privy.user?.email?.address ?? privy.user?.google?.email ?? privy.user?.apple?.email,
      account,
      accountError,
      token,
      pending,
      queued,
      refreshActivity,
      signTypedData,
    }),
    [privy, account, accountError, token, pending, queued, refreshActivity, signTypedData],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
