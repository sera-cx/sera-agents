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

/** Shown in place of personal data until the person signs in. Browsing needs no account. */
export function SignInCard({ title, text }: { title: string; text: string }) {
  const { login, ready } = useSession();
  return (
    <section className="card stack" style={{ gap: 10, maxWidth: 520 }}>
      <div style={{ fontWeight: 700, fontSize: 18 }}>{title}</div>
      <p className="sub" style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
        {text}
      </p>
      <div className="row" style={{ gap: 10 }}>
        <button type="button" className="btn btn-primary" onClick={login} disabled={!ready}>
          Sign in
        </button>
        <span className="muted" style={{ fontSize: 13 }}>
          Same account and wallet as sera.cx
        </span>
      </div>
    </section>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname() ?? "/";
  const { ready, authenticated, login, pending } = useSession();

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
        {ready && !authenticated && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={login}
            style={{ marginLeft: "auto" }}
          >
            Sign in
          </button>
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
        {ready && !authenticated && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={login}
            style={{ marginTop: 12 }}
          >
            Sign in
          </button>
        )}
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
