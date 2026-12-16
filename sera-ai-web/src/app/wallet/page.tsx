"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { Address } from "viem";
import { Activity } from "@/components/Activity";
import { SignInCard } from "@/components/AppShell";
import { ActivityList } from "@/components/SidePanel";
import { accountApi, type Contact } from "@/lib/account";
import { shortAddress } from "@/lib/cards";
import { NETWORK } from "@/lib/config";
import { groupByCurrency, type Holding, holdings } from "@/lib/sera";
import { useSession } from "@/lib/session";

const TOP = 5;
const DUST = 1;
const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

export default function WalletPage() {
  const { ready, authenticated, account, token } = useSession();
  const [hs, setHs] = useState<Holding[]>();
  const [error, setError] = useState<string>();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [showDust, setShowDust] = useState(false);
  const [open, setOpen] = useState<string>();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!account) return;
    holdings(account.wallet_address as Address)
      .then(setHs)
      .catch(() => setError("Couldn't read your balances. Try again in a minute."));
    void token()
      .then(accountApi.contacts)
      .then(setContacts)
      .catch(() => undefined);
  }, [account, token]);

  const groups = useMemo(() => groupByCurrency(hs ?? []), [hs]);
  const q = query.trim().toLowerCase();
  const matching = groups.filter(
    (g) =>
      !q ||
      g.currency.toLowerCase().includes(q) ||
      g.holdings.some((h) => h.token.symbol.toLowerCase().includes(q)),
  );
  // "Dust" is a group whose whole value rounds to under 1 unit; only shown on request.
  const dust = matching.filter((g) => g.total < DUST);
  const real = showDust ? matching : matching.filter((g) => g.total >= DUST);
  const visible = q || showAll ? real : real.slice(0, TOP);
  const usd = groups.find((g) => g.currency === "USD");
  const held = useMemo(() => (hs ?? []).map((h) => h.token.symbol), [hs]);

  async function copy() {
    if (!account) return;
    await navigator.clipboard.writeText(account.wallet_address);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  if (ready && !authenticated)
    return (
      <div className="page">
        <SignInCard
          title="Sign in to see your wallet"
          text="Your balances, transactions and people. It's the same wallet as sera.cx."
        />
      </div>
    );
  return (
    <div className="page">
      <div className="page-head">
        <span className="eyebrow">Wallet</span>
        <h1 className="display">{usd ? `$${fmt(usd.total)}` : hs ? "Your money" : "…"}</h1>
        <p className="lede">
          {hs
            ? `${hs.length} coin${hs.length === 1 ? "" : "s"} in ${groups.length} currenc${groups.length === 1 ? "y" : "ies"}${usd ? ". The big number is your US dollar coins." : "."}`
            : "Reading your balances…"}
        </p>
      </div>

      <div className="wallet-grid">
        <div className="stack">
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <Link
              className="btn btn-primary"
              href={`/?ask=${encodeURIComponent("I want to send money")}`}
            >
              Send
            </Link>
            <Link
              className="btn"
              href={`/?ask=${encodeURIComponent("Request money from someone")}`}
            >
              Request
            </Link>
            <Link className="btn" href={`/?ask=${encodeURIComponent("Convert some of my money")}`}>
              Convert
            </Link>
            <button type="button" className="btn" onClick={copy}>
              {copied ? "Address copied" : "Receive"}
            </button>
          </div>

          <section className="stack" style={{ gap: 12 }} aria-labelledby="money-h">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2 id="money-h" className="h2">
                Your money
              </h2>
            </div>
            {groups.length > TOP && (
              <input
                className="search"
                type="search"
                placeholder="Search coins or currencies"
                aria-label="Search coins or currencies"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
            <div className="list">
              {error && <div className="list-row warn">{error}</div>}
              {!hs && !error && <div className="list-row muted">Reading your balances…</div>}
              {hs && groups.length === 0 && (
                <div className="list-row muted">
                  No coins yet. Tap Receive to copy your address
                  {NETWORK === "sepolia" ? ", or claim test coins on fx.sera.cx" : ""}.
                </div>
              )}
              {visible.map((g) => {
                const isOpen = open === g.currency || g.holdings.length === 1;
                return (
                  <div key={g.currency}>
                    <button
                      type="button"
                      className="list-row"
                      aria-expanded={g.holdings.length > 1 ? open === g.currency : undefined}
                      onClick={() => setOpen(open === g.currency ? undefined : g.currency)}
                    >
                      <div className="badge" aria-hidden="true">
                        {g.currency}
                      </div>
                      <div className="grow">
                        <div style={{ fontWeight: 600 }}>{g.currency}</div>
                        <div className="sub">
                          {g.holdings.length === 1
                            ? g.holdings[0].token.symbol
                            : `${g.holdings.length} coins`}
                        </div>
                      </div>
                      <div className="amount">
                        {fmt(g.total)} {g.currency}
                      </div>
                    </button>
                    {isOpen &&
                      g.holdings.length > 1 &&
                      g.holdings.map((h) => (
                        <div
                          key={h.token.address}
                          className="list-row"
                          style={{ paddingLeft: 70, fontSize: 14 }}
                        >
                          <div className="grow">{h.token.symbol}</div>
                          <div className="amount" style={{ fontWeight: 600 }}>
                            {fmt(Number(h.amount))}
                          </div>
                        </div>
                      ))}
                  </div>
                );
              })}
            </div>
            <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
              {!q && !showAll && real.length > TOP && (
                <button type="button" className="btn btn-sm" onClick={() => setShowAll(true)}>
                  Show all {real.length} currencies
                </button>
              )}
              {dust.length > 0 && (
                <button type="button" className="btn btn-sm" onClick={() => setShowDust(!showDust)}>
                  {showDust
                    ? "Hide small balances"
                    : `${dust.length} small balance${dust.length === 1 ? "" : "s"} hidden`}
                </button>
              )}
              {groups.length > TOP && (
                <Link
                  className="btn btn-sm"
                  href={`/?ask=${encodeURIComponent("Tidy my wallet: which small balances could I convert into one coin?")}`}
                >
                  Ask Sera to tidy up
                </Link>
              )}
            </div>
          </section>

          <Activity held={held} />
        </div>

        <div className="stack">
          <ActivityList />
          <section className="card stack" style={{ gap: 10 }} aria-labelledby="people-h">
            <div id="people-h" style={{ fontWeight: 600 }}>
              People
            </div>
            {contacts.length === 0 && (
              <div className="sub">
                Ask Sera to save someone, like “Save Mum, 0x…”. You approve every new contact.
              </div>
            )}
            {contacts.map((c) => (
              <div
                key={c.id}
                className="row"
                style={{ justifyContent: "space-between", fontSize: 14 }}
              >
                <span style={{ fontWeight: 600 }}>{c.label}</span>
                <span className="mono muted">{shortAddress(c.address)}</span>
              </div>
            ))}
          </section>
          <section className="card stack" style={{ gap: 8 }}>
            <div style={{ fontWeight: 600 }}>Your address</div>
            <div className="mono" style={{ fontSize: 13, overflowWrap: "anywhere" }}>
              {account?.wallet_address ?? "…"}
            </div>
            <div className="sub">
              Same wallet as sera.cx. Only send Ethereum{" "}
              {NETWORK === "sepolia" ? "Sepolia test" : ""} stablecoins to it.
            </div>
            <button
              type="button"
              className="btn btn-sm"
              style={{ alignSelf: "flex-start" }}
              onClick={copy}
            >
              {copied ? "Copied" : "Copy address"}
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
