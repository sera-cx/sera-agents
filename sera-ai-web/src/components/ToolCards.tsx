"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { accountApi } from "@/lib/account";
import { type Card, shortAddress } from "@/lib/cards";
import { useSession } from "@/lib/session";

function Countdown({ until }: { until: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const left = Math.max(0, Math.floor((Date.parse(until) - now) / 1000));
  if (!Number.isFinite(left) || left === 0) return <>Sending now</>;
  return (
    <>
      Goes in {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
    </>
  );
}

function QueuedCard({ c }: { c: Extract<Card, { kind: "queued" }> }) {
  const { token, refreshActivity } = useSession();
  const [state, setState] = useState<"idle" | "busy" | "cancelled" | "failed">("idle");
  const [msg, setMsg] = useState<string>();
  const live = Date.parse(c.until) > Date.now();
  async function cancel() {
    setState("busy");
    try {
      const r = await accountApi.cancel(await token(), c.paymentId);
      setState(r.cancelled ? "cancelled" : "failed");
      setMsg(r.message);
      void refreshActivity();
    } catch (e) {
      setState("failed");
      setMsg(e instanceof Error ? e.message : "Couldn't cancel.");
    }
  }
  return (
    <div className="tcard">
      <div className="tcard-head" style={{ flexWrap: "wrap" }}>
        <div>
          <div style={{ fontWeight: 600 }}>
            {c.amount} {c.token} to {c.label ?? shortAddress(c.to)}
            {c.receiveAs && c.receiveAs !== c.token ? `, as ${c.receiveAs}` : ""}
          </div>
          <div className="sub" aria-live="polite">
            {state === "cancelled" ? (
              "Cancelled. Nothing was sent."
            ) : state === "failed" ? (
              msg
            ) : (
              <Countdown until={c.until} />
            )}
          </div>
        </div>
        {state !== "cancelled" && live && (
          <button
            type="button"
            className="btn btn-sm"
            style={{ borderColor: "#0b0b0f", fontWeight: 600 }}
            onClick={cancel}
            disabled={state === "busy"}
          >
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

function LinkCard({ c }: { c: Extract<Card, { kind: "link" }> }) {
  const [copied, setCopied] = useState(false);
  const canShare = typeof navigator !== "undefined" && "share" in navigator;
  return (
    <div className="tcard">
      <div className="tcard-flag ok">{c.title}</div>
      <div className="mono" style={{ fontSize: 13, overflowWrap: "anywhere" }}>
        {c.url}
      </div>
      <div className="row">
        {canShare && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => navigator.share({ url: c.url }).catch(() => {})}
          >
            Share
          </button>
        )}
        <button
          type="button"
          className={`btn btn-sm${canShare ? "" : " btn-primary"}`}
          onClick={async () => {
            await navigator.clipboard.writeText(c.url);
            setCopied(true);
          }}
        >
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>
    </div>
  );
}

export function ToolCards({ cards }: { cards: Card[] }) {
  return (
    <>
      {cards.map((c, i) => {
        const key = `${c.kind}-${i}`;
        if (c.kind === "approval")
          return (
            <div className="tcard" key={key}>
              <div className="tcard-head">
                <span className="tcard-flag">Waiting for you</span>
                <span className="sub">{c.tier >= 3 ? "Extra checks" : "Tap + confirm"}</span>
              </div>
              {c.reasons.length > 0 && (
                <div style={{ fontSize: 14, color: "#45454f" }}>{c.reasons.join(". ")}.</div>
              )}
              <div className="row">
                <Link href={`/approve/${encodeURIComponent(c.id)}`} className="btn btn-primary">
                  Review and approve
                </Link>
              </div>
            </div>
          );
        if (c.kind === "queued") return <QueuedCard key={key} c={c} />;
        if (c.kind === "link") return <LinkCard key={key} c={c} />;
        return (
          <div className="tcard" key={key}>
            <span className="tcard-flag err">Couldn't finish</span>
            <div style={{ fontSize: 14 }}>{c.message}</div>
          </div>
        );
      })}
    </>
  );
}
