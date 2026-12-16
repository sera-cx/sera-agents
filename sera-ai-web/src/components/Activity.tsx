"use client";

import { useEffect, useMemo, useState } from "react";
import type { Address } from "viem";
import { accountApi, type Contact, type QueuedPayment } from "@/lib/account";
import { recentActivity, type Tx } from "@/lib/activity";
import { shortAddress } from "@/lib/cards";
import { EXPLORER_URL } from "@/lib/config";
import { useSession } from "@/lib/session";

type Row = {
  key: string;
  time: number;
  title: string;
  sub: string;
  amount: string;
  tone: "in" | "out" | "neutral";
  status?: string;
  href?: string;
};

const fmt = (n: string) => Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
const when = (t: number) =>
  new Date(t).toLocaleString([], {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const STATUS: Record<string, string> = {
  queued: "Going out soon",
  sent: "Sent",
  done: "Sent",
  cancelled: "Cancelled",
  failed: "Failed",
};

/** Transactions, newest first: payments Sera queued for you plus on-chain transfers. */
export function Activity({ held, limit }: { held: string[]; limit?: number }) {
  const { account, token, queued } = useSession();
  const [txs, setTxs] = useState<Tx[]>();
  const [payments, setPayments] = useState<QueuedPayment[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [error, setError] = useState<string>();
  const [filter, setFilter] = useState<"all" | "out" | "in">("all");

  const heldKey = held.join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload when a queued payment leaves the list.
  useEffect(() => {
    if (!account) return;
    let live = true;
    recentActivity(account.wallet_address as Address, heldKey ? heldKey.split(",") : [])
      .then((t) => live && setTxs(t))
      .catch(() => live && setError("Couldn't load on-chain activity. Try again in a minute."));
    void token()
      .then((t) => Promise.all([accountApi.payments(t), accountApi.contacts(t)]))
      .then(([p, c]) => {
        if (!live) return;
        setPayments(p);
        setContacts(c);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [account, heldKey, token, queued.length]);

  const rows = useMemo(() => {
    const name = (a: string) =>
      contacts.find((c) => c.address.toLowerCase() === a.toLowerCase())?.label ?? shortAddress(a);
    const out: Row[] = [];
    for (const p of payments) {
      if (p.status !== "queued" && p.status !== "cancelled" && p.status !== "failed") continue;
      out.push({
        key: `p:${p.id}`,
        time: Date.parse(p.status === "queued" ? p.release_at : p.created_at),
        title: `To ${p.label ?? name(p.to)}`,
        sub:
          p.receive_as && p.receive_as !== p.token ? `They get ${p.receive_as}` : "Payment by Sera",
        amount: `−${fmt(p.amount)} ${p.token}`,
        tone: p.status === "queued" ? "out" : "neutral",
        status: STATUS[p.status] ?? p.status,
      });
    }
    for (const t of txs ?? []) {
      const base = { key: t.hash, time: t.time ?? 0, href: `${EXPLORER_URL}/tx/${t.hash}` };
      if (t.kind === "converted" && t.out && t.in)
        out.push({
          ...base,
          title: `Converted ${t.out.token.symbol} to ${t.in.token.symbol}`,
          sub: `${fmt(t.out.amount)} ${t.out.token.symbol} → ${fmt(t.in.amount)} ${t.in.token.symbol}`,
          amount: `+${fmt(t.in.amount)} ${t.in.token.symbol}`,
          tone: "neutral",
        });
      else if (t.out)
        out.push({
          ...base,
          title: `To ${name(t.out.counterparty)}`,
          sub: "Sent",
          amount: `−${fmt(t.out.amount)} ${t.out.token.symbol}`,
          tone: "out",
        });
      else if (t.in)
        out.push({
          ...base,
          title: `From ${name(t.in.counterparty)}`,
          sub: "Received",
          amount: `+${fmt(t.in.amount)} ${t.in.token.symbol}`,
          tone: "in",
        });
    }
    return out
      .filter((r) => filter === "all" || (filter === "in" ? r.tone === "in" : r.tone !== "in"))
      .sort((a, b) => b.time - a.time);
  }, [txs, payments, contacts, filter]);

  const shown = limit ? rows.slice(0, limit) : rows;
  return (
    <section className="stack" style={{ gap: 12 }} aria-labelledby="activity-h">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 id="activity-h" className="h2">
          Activity
        </h2>
        {!limit && (
          <fieldset className="seg" aria-label="Filter activity">
            {(["all", "out", "in"] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                {f === "all" ? "All" : f === "out" ? "Money out" : "Money in"}
              </button>
            ))}
          </fieldset>
        )}
      </div>
      <div className="list">
        {txs === undefined && !error && (
          <div className="list-row muted">Loading your transactions…</div>
        )}
        {error && <div className="list-row warn">{error}</div>}
        {txs !== undefined && shown.length === 0 && (
          <div className="list-row muted">No transactions in the last 7 days.</div>
        )}
        {shown.map((r) => {
          const body = (
            <>
              <div className={`badge tx-${r.tone}`} aria-hidden="true">
                {r.tone === "in" ? "↓" : r.tone === "out" ? "↑" : "⇄"}
              </div>
              <div className="grow">
                <div style={{ fontWeight: 600 }}>{r.title}</div>
                <div className="sub">
                  {r.sub}
                  {r.time ? ` · ${when(r.time)}` : ""}
                </div>
              </div>
              <div className="right">
                <div className={`amount ${r.tone}`}>{r.amount}</div>
                {r.status && <div className="sub">{r.status}</div>}
              </div>
            </>
          );
          return r.href ? (
            <a key={r.key} className="list-row" href={r.href} target="_blank" rel="noreferrer">
              {body}
            </a>
          ) : (
            <div key={r.key} className="list-row">
              {body}
            </div>
          );
        })}
      </div>
      {!limit && <p className="sub">Shows the last 7 days. Tap a row to see it on Etherscan.</p>}
    </section>
  );
}
