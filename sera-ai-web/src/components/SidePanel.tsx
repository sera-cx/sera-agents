"use client";

import Link from "next/link";
import { shortAddress } from "@/lib/cards";
import { pendingSummary } from "@/lib/pending";
import { useSession } from "@/lib/session";
import { SignInCard } from "./AppShell";

export function ActivityList() {
  const { pending, queued } = useSession();
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div style={{ fontWeight: 600 }}>Waiting for you</div>
      {pending.length === 0 && <div className="sub">Nothing to approve.</div>}
      {pending.slice(0, 5).map((p) => (
        <Link
          key={p.id}
          href={`/approve/${encodeURIComponent(p.id)}`}
          className="btn"
          style={{
            justifyContent: "space-between",
            borderRadius: 12,
            background: "#fff8ec",
            fontSize: 14,
          }}
        >
          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{pendingSummary(p)}</span>
          <b>Review</b>
        </Link>
      ))}
      <div style={{ fontWeight: 600, paddingTop: 6 }}>Going out soon</div>
      {queued.length === 0 && <div className="sub">No payments in their cancel window.</div>}
      {queued.slice(0, 5).map((q) => (
        <div key={q.id} className="row" style={{ justifyContent: "space-between", fontSize: 14 }}>
          <span>
            {q.amount} {q.token} → {q.label ?? shortAddress(q.to)}
          </span>
          <span className="muted">
            {new Date(q.release_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </span>
        </div>
      ))}
    </div>
  );
}

export function SidePanel() {
  const { account, ready, authenticated } = useSession();
  if (ready && !authenticated)
    return (
      <aside className="side-col" aria-label="At a glance">
        <SignInCard
          title="Your money, at a glance"
          text="Sign in to see your balance, what's waiting for you and payments going out soon."
        />
      </aside>
    );
  return (
    <aside className="side-col" aria-label="At a glance">
      <div className="card-dark stack" style={{ gap: 6 }}>
        <div style={{ fontSize: 13, color: "#c9c9d2" }}>Your Sera wallet</div>
        <div className="mono" style={{ fontSize: 15 }}>
          {account ? shortAddress(account.wallet_address) : "Setting up…"}
        </div>
        <Link
          href="/wallet"
          className="btn btn-primary btn-sm"
          style={{ alignSelf: "flex-start", marginTop: 10 }}
        >
          Open wallet
        </Link>
      </div>
      <ActivityList />
      <Link href="/wallet#activity-h" className="btn btn-sm" style={{ alignSelf: "flex-start" }}>
        See all transactions
      </Link>
    </aside>
  );
}
