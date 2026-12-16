"use client";
// Pay a list of people from one stablecoin: quote everyone up front, show the
// total, then pay one by one. Each payment is its own signature, so the user
// can stop at any point and nothing is paid that they didn't sign.
import { useEffect, useMemo, useState } from "react";
import type { SwapQuote } from "./api";
import type { PayResult } from "./pay";
import { stepLabel, usePayment, useSera } from "./react";
import { CURRENCY_SYMBOL, fromRaw, money, tokenForCurrency, toRaw } from "./tokens";
import { Button, Notice } from "./ui";

export interface BatchRow {
  name: string;
  address: string;
  currency: string;
  amount: string;
  /** Exact stablecoin to deliver; defaults to the currency's main one. */
  receive?: string;
  /** Shown under the name, e.g. an invoice number. */
  detail?: string;
}

type RowState = {
  quote?: SwapQuote | null;
  error?: string;
  status: "quoting" | "ready" | "paying" | "paid" | "failed";
  result?: PayResult;
};

export function BatchPay({
  rows,
  payWith,
  cta = "Pay",
  onRowPaid,
}: {
  rows: BatchRow[];
  payWith: string;
  cta?: string;
  onRowPaid?: (row: BatchRow, result: PayResult, index: number) => void;
}) {
  const { tokens, mode, address, login } = useSera();
  const payment = usePayment();
  const from = tokens.find((t) => t.symbol === payWith);
  const resolved = useMemo(
    () =>
      rows.map((r) => {
        const to = r.receive
          ? tokens.find((t) => t.symbol === r.receive)
          : tokenForCurrency(tokens, r.currency);
        let amountOut = 0n;
        try {
          amountOut = to ? toRaw(r.amount, to) : 0n;
        } catch {}
        return { r, to, amountOut };
      }),
    [rows, tokens],
  );
  const [state, setState] = useState<RowState[]>([]);
  const [running, setRunning] = useState(false);
  const { quote, run } = payment;

  useEffect(() => {
    if (!from) return;
    let live = true;
    setState(resolved.map(() => ({ status: "quoting" })));
    resolved.forEach(async (x, i) => {
      const set = (s: RowState) =>
        live && setState((prev) => prev.map((p, j) => (j === i ? s : p)));
      if (!x.to)
        return set({ status: "failed", error: `No ${x.r.currency} stablecoin on Sera here` });
      if (x.amountOut <= 0n) return set({ status: "failed", error: "No amount" });
      try {
        const q = await quote({
          from,
          to: x.to,
          recipient: x.r.address as `0x${string}`,
          amountOut: x.amountOut,
        });
        set({ status: "ready", quote: q });
      } catch (e) {
        set({ status: "failed", error: e instanceof Error ? e.message : String(e) });
      }
    });
    return () => {
      live = false;
    };
  }, [resolved, from, quote]);

  if (!from) return <Notice>Loading Sera tokens…</Notice>;

  const totalIn = state.reduce((s, x, i) => {
    if (x.status !== "ready" && x.status !== "paid") return s;
    return s + (x.quote ? BigInt(x.quote.route_params.maxInputAmount) : resolved[i].amountOut);
  }, 0n);
  const ready = state.filter((s) => s.status === "ready").length;
  const paid = state.filter((s) => s.status === "paid").length;

  async function payAll() {
    if (!from) return;
    setRunning(true);
    for (const [i, x] of resolved.entries()) {
      if (state[i]?.status !== "ready" || !x.to) continue;
      setState((prev) => prev.map((p, j) => (j === i ? { ...p, status: "paying" } : p)));
      const res = await run({
        from,
        to: x.to,
        recipient: x.r.address as `0x${string}`,
        amountOut: x.amountOut,
      });
      setState((prev) =>
        prev.map((p, j) =>
          j === i
            ? {
                ...p,
                status: res ? "paid" : "failed",
                result: res ?? undefined,
                error: res ? undefined : "Not paid",
              }
            : p,
        ),
      );
      if (!res) break;
      onRowPaid?.(x.r, res, i);
    }
    setRunning(false);
  }

  return (
    <div className="sa-pay">
      <ul className="sa-list">
        {resolved.map((x, i) => {
          const s = state[i];
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows can repeat a name or address
            <li key={i}>
              <span className="sa-avatar" aria-hidden="true">
                {x.r.name[0]?.toUpperCase() ?? "?"}
              </span>
              <div className="sa-grow">
                <div>{x.r.name}</div>
                <div className="sa-sub">
                  {s?.status === "failed"
                    ? s.error
                    : s?.quote
                      ? `${money(fromRaw(s.quote.route_params.maxInputAmount, from))} ${from.symbol}${x.r.detail ? ` · ${x.r.detail}` : ""}`
                      : s?.status === "quoting"
                        ? "Getting rate…"
                        : `Direct ${from.symbol} transfer${x.r.detail ? ` · ${x.r.detail}` : ""}`}
                </div>
              </div>
              <span className="sa-num">
                {CURRENCY_SYMBOL[x.r.currency] ?? ""}
                {money(x.r.amount)}
              </span>
              <span className={`sa-tag ${s?.status === "paid" ? "sa-tag-ok" : ""}`}>
                {s?.status === "paid"
                  ? "Paid"
                  : s?.status === "paying"
                    ? "Paying"
                    : s?.status === "failed"
                      ? "Skipped"
                      : "Ready"}
              </span>
            </li>
          );
        })}
      </ul>
      <dl className="sa-quote">
        <div>
          <dt>Total from your wallet</dt>
          <dd>
            {money(fromRaw(totalIn, from))} {from.symbol}
          </dd>
        </div>
        <div>
          <dt>Signatures</dt>
          <dd>One per payment</dd>
        </div>
      </dl>
      {running ? (
        <div className="sa-progress" aria-live="polite">
          <span className="sa-spinner" aria-hidden="true" />
          {stepLabel(payment.step) || "Working"}
        </div>
      ) : null}
      {payment.error ? <Notice tone="error">{payment.error}</Notice> : null}
      {mode === "demo" ? (
        <Notice>Demo mode: real Sera quotes, nothing is signed or sent.</Notice>
      ) : null}
      {mode !== "demo" && !address ? (
        <Button className="sa-btn-block" onClick={login}>
          Sign in to pay
        </Button>
      ) : (
        <Button className="sa-btn-block" disabled={running || ready === 0} onClick={payAll}>
          {running
            ? "Paying…"
            : ready === 0 && paid > 0
              ? "All paid"
              : `${cta} ${ready} ${ready === 1 ? "payment" : "payments"}`}
        </Button>
      )}
    </div>
  );
}
