"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NETWORK } from "@/lib/config";
import { useSession } from "@/lib/session";

const NAV = [
  { href: "/", label: "Sera AI" },
  { href: "/wallet", label: "Wallet" },
  { href: "/markets", label: "Markets" },
  { href: "/apps", label: "Apps" },
  { href: "/me", label: "Me" },
];

function isActive(path: string, href: string) {
  return href === "/" ? path === "/" || path.startsWith("/approve") : path.startsWith(href);
}

export function Brand() {
  return (
    <Link href="/" className="brand" aria-label="Sera AI home">
      <span className="brand-mark" aria-hidden="true">
        S
      </span>
      <span className="brand-word">
        sera<span className="brand-pill">AI</span>
      </span>
    </Link>
  );
}

function SignIn() {
  const { login, ready } = useSession();
  return (
    <main className="welcome">
      <div className="welcome-card">
        <Brand />
        <h1 className="display">Move money by asking.</h1>
        <p className="lede">
          Sera sends, requests and converts stablecoins for you. Small payments to people you trust
          can go on their own; everything else waits for your approval.
        </p>
        <div className="row">
          <button
            type="button"
            className="btn btn-primary btn-lg"
            onClick={login}
            disabled={!ready}
          >
            Sign in
          </button>
          <span className="muted" style={{ fontSize: 14 }}>
            Same account and wallet as sera.cx
          </span>
        </div>
        {NETWORK !== "mainnet" && (
          <p className="note">This is the Sepolia testnet version. It uses test money only.</p>
        )}
      </div>
    </main>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname() ?? "/";
  const { ready, authenticated, pending } = useSession();

  if (!ready)
    return (
      <main className="welcome" aria-busy="true">
        <Brand />
      </main>
    );
  if (!authenticated) return <SignIn />;

  const waiting = pending.length;
  return (
    <div className="shell">
      <header className="topbar">
        <Brand />
        {NETWORK !== "mainnet" && (
          <span
            className="btn-sm"
            style={{
              background: "#fff3dc",
              color: "#8a4b00",
              borderRadius: 12,
              padding: "4px 10px",
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            Testnet
          </span>
        )}
      </header>
      <nav className="rail" aria-label="Main">
        <Brand />
        {NAV.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            className="nav-link"
            aria-current={isActive(path, n.href) ? "page" : undefined}
          >
            <span className="nav-dot" aria-hidden="true" />
            {n.label}
            {n.href === "/" && waiting > 0 && (
              <span className="nav-badge">
                {waiting}
                <span className="sr-only"> waiting for you</span>
              </span>
            )}
          </Link>
        ))}
        <div className="net-note">
          <b>{NETWORK === "mainnet" ? "Ethereum mainnet" : "Sepolia testnet"}</b>
          {NETWORK === "mainnet" ? "Real money. Check before you approve." : "Test money only."}
        </div>
      </nav>
      <main className="main">{children}</main>
      <nav className="tabbar" aria-label="Main">
        {NAV.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            className="tab"
            aria-current={isActive(path, n.href) ? "page" : undefined}
          >
            <span className="tab-icon" aria-hidden="true" />
            {n.label}
            {n.href === "/" && waiting > 0 && <span className="nav-badge">{waiting}</span>}
          </Link>
        ))}
      </nav>
    </div>
  );
}
