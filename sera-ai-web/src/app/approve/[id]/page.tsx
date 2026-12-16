"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { type Address, parseUnits } from "viem";
import { SignInCard } from "@/components/AppShell";
import { ApiError, accountApi, type Pending } from "@/lib/account";
import { shortAddress } from "@/lib/cards";
import { SERA_WEB_URL } from "@/lib/config";
import { pendingSummary } from "@/lib/pending";
import {
  INTENT_TYPES,
  quoteSwap,
  type SwapQuote,
  seraConfig,
  seraTokens,
  submitSwap,
} from "@/lib/sera";
import { useSession } from "@/lib/session";

type Phase =
  | "loading"
  | "ready"
  | "quoting"
  | "signing"
  | "sending"
  | "done"
  | "declined"
  | "error";

const DECIDE_ONLY = new Set(["contact_add", "contact_remove", "schedule"]);

export default function ApprovePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { ready, authenticated, account, token, signTypedData, refreshActivity } = useSession();
  const [p, setP] = useState<Pending>();
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<string>();
  const [quote, setQuote] = useState<{ q: SwapQuote; youPay: string; theyGet: string }>();
  const [typed, setTyped] = useState("");

  useEffect(() => {
    if (!account) return;
    token()
      .then((t) => accountApi.getPending(t, id))
      .then((x) => {
        setP(x);
        setPhase(x.status === "pending" ? "ready" : x.status === "approved" ? "done" : "declined");
      })
      .catch((e) => {
        setError(
          e instanceof ApiError && e.status === 404
            ? "This request doesn't exist or isn't yours."
            : String(e.message ?? e),
        );
        setPhase("error");
      });
  }, [account, id, token]);

  const d = (p?.details ?? {}) as Record<string, string | undefined>;
  const crossToken = p?.kind === "send" && !!d.receive_as && d.receive_as !== d.token;
  const sameTokenSend = p?.kind === "send" && !crossToken;
  const handledHere = crossToken || (p ? DECIDE_ONLY.has(p.kind) : false);
  // Tier 3 (strong confirmation): the person types the amount or the name back.
  const confirmWord =
    p?.tier === 3 ? (p.kind === "send" ? d.amount : (d.label ?? d.address)) : undefined;
  const confirmed = !confirmWord || typed.trim().toLowerCase() === confirmWord.toLowerCase();

  // Show the live quote for conversions before the person approves.
  useEffect(() => {
    if (!p || !account || phase !== "ready" || !crossToken || quote) return;
    let live = true;
    (async () => {
      const tokens = await seraTokens();
      const from = tokens.find((t) => t.symbol === d.token);
      const to = tokens.find((t) => t.symbol === d.receive_as);
      if (!from || !to || !d.to || !d.amount)
        throw new Error("This request names a coin Sera doesn't list.");
      const q = await quoteSwap({
        from,
        to,
        amount: d.amount,
        owner: account.wallet_address as Address,
        recipient: d.to as Address,
      });
      const fmt = (raw: string, dec: number) =>
        (Number(raw) / 10 ** dec).toLocaleString(undefined, { maximumFractionDigits: 4 });
      if (live)
        setQuote({
          q,
          youPay: `${fmt(q.route_params.maxInputAmount, from.decimals)} ${from.symbol}`,
          theyGet: `${fmt(q.route_params.minOutputAmount, to.decimals)} ${to.symbol}`,
        });
    })().catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [p, account, phase, crossToken, quote, d.token, d.receive_as, d.to, d.amount]);

  async function approve() {
    if (!p || !account) return;
    setError(undefined);
    try {
      const t = await token();
      if (DECIDE_ONLY.has(p.kind)) {
        setPhase("sending");
        await accountApi.decide(t, p.id, true);
      } else if (crossToken) {
        setPhase("quoting");
        const tokens = await seraTokens();
        const from = tokens.find((x) => x.symbol === d.token);
        const to = tokens.find((x) => x.symbol === d.receive_as);
        if (!from || !to || !d.to || !d.amount)
          throw new Error("This request names a coin Sera doesn't list.");
        // A fresh quote: the one on screen may be over two minutes old.
        const [config, q] = await Promise.all([
          seraConfig(),
          quoteSwap({
            from,
            to,
            amount: d.amount,
            owner: account.wallet_address as Address,
            recipient: d.to as Address,
          }),
        ]);
        const rp = q.route_params;
        if (rp.recipient.toLowerCase() !== d.to.toLowerCase())
          throw new Error("Sera's quote pays someone else. Stopped.");
        if (rp.taker.toLowerCase() !== account.wallet_address.toLowerCase())
          throw new Error("Sera's quote is for another wallet. Stopped.");
        if (BigInt(rp.maxInputAmount) > parseUnits(d.amount, from.decimals))
          throw new Error("Sera's quote asks for more than you approved. Stopped.");
        setPhase("signing");
        const signature = await signTypedData({
          domain: {
            name: "Sera",
            version: "1",
            chainId: config.chain_id,
            verifyingContract: config.sera_address,
          },
          types: INTENT_TYPES,
          primaryType: "Intent",
          message: {
            taker: rp.taker,
            inputToken: rp.inputToken,
            outputToken: rp.outputToken,
            maxInputAmount: BigInt(rp.maxInputAmount),
            minOutputAmount: BigInt(rp.minOutputAmount),
            recipient: rp.recipient,
            initialDepositAmount: BigInt(rp.initialDepositAmount),
            uuid: BigInt(rp.uuid),
            deadline: Number(rp.deadline),
          },
          title: `Send ${d.amount} ${d.token}`,
        });
        let permit: { permit_signature?: string; permit_deadline?: number } = {};
        const e = q.permit?.eip712;
        if (e) {
          if (String(e.message.spender ?? "").toLowerCase() !== config.sera_address.toLowerCase())
            throw new Error("Sera's permit names another spender. Stopped.");
          const ps = await signTypedData({ ...e, title: `Let Sera use ${d.token}` });
          permit = { permit_signature: ps, permit_deadline: Number(e.message.deadline) };
        }
        setPhase("sending");
        // Never retried automatically: a second POST could pay twice.
        const r = await submitSwap({ uuid: q.uuid, signature, ...permit });
        await accountApi.decide(t, p.id, true, { trade_id: r.trade_id ?? q.uuid });
      } else return;
      setPhase("done");
      void refreshActivity();
    } catch (e) {
      setPhase("ready");
      const msg = e instanceof Error ? e.message : String(e);
      setError(
        /reject|denied|cancel/i.test(msg) ? "You cancelled the signature. Nothing moved." : msg,
      );
    }
  }

  async function decline() {
    if (!p) return;
    try {
      await accountApi.decide(await token(), p.id, false);
      setPhase("declined");
      void refreshActivity();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  if (ready && !authenticated)
    return (
      <div className="page">
        <SignInCard
          title="Sign in to review this request"
          text="Only you can approve it. Nothing moves until you do."
        />
      </div>
    );
  if (phase === "loading") return <div className="page muted">Loading the request…</div>;
  if (phase === "error" || !p)
    return (
      <div className="page" style={{ maxWidth: 560 }}>
        <div className="error-box">{error ?? "Something went wrong."}</div>
        <Link className="btn" href="/" style={{ alignSelf: "flex-start" }}>
          Back to Sera
        </Link>
      </div>
    );

  const busy = phase === "quoting" || phase === "signing" || phase === "sending";
  return (
    <div className="page" style={{ maxWidth: 560 }}>
      <div className="page-head">
        <span className="eyebrow">
          {phase === "done" ? "Approved" : phase === "declined" ? "Declined" : "Waiting for you"}
        </span>
        <h1 className="display" style={{ fontSize: 36 }}>
          {pendingSummary(p)}
        </h1>
      </div>

      <section className="card stack" style={{ gap: 14 }}>
        <dl className="kv">
          {p.kind === "send" && (
            <>
              <dt>To</dt>
              <dd>{d.label ? `${d.label} · ${shortAddress(d.to ?? "")}` : d.to}</dd>
              <dt>You pay</dt>
              <dd>{quote?.youPay ?? `${d.amount} ${d.token}`}</dd>
              <dt>They get</dt>
              <dd>
                {crossToken
                  ? quote?.theyGet
                    ? `at least ${quote.theyGet}`
                    : "Getting Sera's rate…"
                  : `${d.amount} ${d.token}`}
              </dd>
              <dt>Fee</dt>
              <dd>{crossToken ? "Included in the rate, no gas" : "Network gas"}</dd>
            </>
          )}
          {(p.kind === "contact_add" || p.kind === "contact_remove") && (
            <>
              <dt>Name</dt>
              <dd>{d.label ?? "—"}</dd>
              <dt>Address</dt>
              <dd className="mono" style={{ fontSize: 13 }}>
                {d.address ?? "—"}
              </dd>
            </>
          )}
          {p.kind !== "send" &&
            p.kind !== "contact_add" &&
            p.kind !== "contact_remove" &&
            Object.entries(d)
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k} style={{ display: "contents" }}>
                  <dt>{k.replace(/_/g, " ")}</dt>
                  <dd>{String(v)}</dd>
                </div>
              ))}
          <dt>Asked</dt>
          <dd>{new Date(p.created_at).toLocaleString()}</dd>
        </dl>

        {p.kind === "contact_add" && phase === "ready" && (
          <p className="note" style={{ margin: 0 }}>
            Check the address with the person another way, like a call. Money sent to a wrong
            address can't be returned.
          </p>
        )}
        {p.kind === "schedule" && phase === "ready" && (
          <p className="note" style={{ margin: 0 }}>
            Approving saves this plan. Until AI payments launch, Sera will still ask you before each
            payment.
          </p>
        )}

        {phase === "ready" && confirmWord && handledHere && (
          <label className="stack" style={{ gap: 6 }}>
            <span className="sub" style={{ fontSize: 14 }}>
              This is a big one. Type <b>{confirmWord}</b> to confirm.
            </span>
            <input
              className="search"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
            />
          </label>
        )}

        {error && (
          <div className="error-box" role="alert">
            {error}
          </div>
        )}

        {phase === "done" && (
          <div className="tcard-flag ok">
            Done. {p.kind === "send" ? "Your payment is on its way." : "Saved."}
          </div>
        )}
        {phase === "declined" && <div className="tcard-flag">Declined. Nothing moved.</div>}

        {(phase === "ready" || busy) && (
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            {handledHere ? (
              <button
                type="button"
                className="btn btn-primary btn-lg"
                disabled={busy || !confirmed || (crossToken && !quote && !error)}
                onClick={approve}
              >
                {phase === "quoting"
                  ? "Getting rate…"
                  : phase === "signing"
                    ? "Confirm in your wallet…"
                    : phase === "sending"
                      ? "Sending…"
                      : "Approve"}
              </button>
            ) : (
              <a
                className="btn btn-primary btn-lg"
                href={sameTokenSend ? `${SERA_WEB_URL}/send` : SERA_WEB_URL}
                target="_blank"
                rel="noreferrer"
              >
                Finish on {new URL(SERA_WEB_URL).host}
              </a>
            )}
            <button type="button" className="btn btn-lg" disabled={busy} onClick={decline}>
              Decline
            </button>
          </div>
        )}
        {phase === "ready" && !handledHere && (
          <p className="sub" style={{ margin: 0 }}>
            {sameTokenSend
              ? "Sending the same coin needs a little ETH for gas, which ai.sera.cx can't pay yet. Finish it on Sera, then decline here."
              : "This one needs a Sera screen that ai.sera.cx doesn't have yet. Finish it on Sera."}
          </p>
        )}
        {(phase === "done" || phase === "declined") && (
          <button
            type="button"
            className="btn"
            style={{ alignSelf: "flex-start" }}
            onClick={() => router.push("/")}
          >
            Back to Sera
          </button>
        )}
      </section>
      <p className="sub">
        Only approve what you asked Sera to do. Sera never asks for your password or recovery
        phrase.
      </p>
    </div>
  );
}
