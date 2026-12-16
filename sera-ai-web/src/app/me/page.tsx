"use client";

import { useState } from "react";
import { SignInCard } from "@/components/AppShell";
import { NETWORK } from "@/lib/config";
import { useSession } from "@/lib/session";

export default function MePage() {
  const { ready, authenticated, email, account, logout } = useSession();
  const [copied, setCopied] = useState(false);
  if (ready && !authenticated)
    return (
      <div className="page">
        <SignInCard
          title="Sign in to see your account"
          text="Use email, Google or Apple, or your own wallet. Same account as sera.cx."
        />
      </div>
    );
  return (
    <div className="page" style={{ maxWidth: 640 }}>
      <div className="page-head">
        <span className="eyebrow">Me</span>
        <h1 className="display">Your account</h1>
      </div>
      <section className="card">
        <dl className="kv">
          <dt>Signed in as</dt>
          <dd>{email ?? "Wallet sign-in"}</dd>
          <dt>Sera wallet</dt>
          <dd className="mono" style={{ fontWeight: 500, fontSize: 13 }}>
            {account?.wallet_address ?? "…"}
          </dd>
          <dt>Wallet type</dt>
          <dd>
            {account
              ? account.embedded_wallet
                ? "Sera wallet (email or social sign-in)"
                : "Your own wallet"
              : "…"}
          </dd>
          <dt>Network</dt>
          <dd>{NETWORK === "sepolia" ? "Ethereum Sepolia (test money)" : "Ethereum"}</dd>
        </dl>
        {account && (
          <button
            type="button"
            className="btn btn-sm"
            style={{ marginTop: 14 }}
            onClick={async () => {
              await navigator.clipboard.writeText(account.wallet_address);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? "Copied" : "Copy address"}
          </button>
        )}
      </section>
      <section className="card stack" style={{ gap: 8 }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div style={{ fontWeight: 600 }}>AI payments</div>
          <span className="tcard-flag">Coming soon</span>
        </div>
        <p className="sub" style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
          Give Sera a monthly budget for people you trust, so small payments go out without a tap.
          Until then, Sera asks you to approve every payment.
        </p>
      </section>
      <section className="card stack" style={{ gap: 8 }}>
        <div style={{ fontWeight: 600 }}>Help and legal</div>
        <a href="https://sera.cx" target="_blank" rel="noreferrer">
          sera.cx
        </a>
        <p className="sub" style={{ margin: 0 }}>
          Sera can make mistakes. Check every amount before you approve. Nothing Sera says is
          financial advice.
        </p>
      </section>
      <button
        type="button"
        className="btn"
        style={{ alignSelf: "flex-start" }}
        onClick={() => void logout()}
      >
        Sign out
      </button>
    </div>
  );
}
