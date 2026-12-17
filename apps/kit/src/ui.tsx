"use client";
import { type ButtonHTMLAttributes, type ReactNode, useEffect, useRef, useState } from "react";
import { SeraError, type SeraToken, type SwapQuote } from "./api";
import type { PayResult } from "./pay";
import { friendlyError, stepLabel, usePayment, useSera } from "./react";
import type { AppId } from "./region";
import { fromRaw, money } from "./tokens";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export { short as shortAddress };

export function AppShell({ app, children }: { app: AppId; children: ReactNode }) {
  const { mode, address, login, logout, ready, network, region } = useSera();
  const { name: title, tagline, romanised } = region.apps[app];
  const repoPath = app;
  // Next streams the layout's static title in after hydration; keep ours.
  useEffect(() => {
    const t = `${title} · Built on Sera`;
    const apply = () => {
      if (document.title !== t) document.title = t;
    };
    apply();
    const obs = new MutationObserver(apply);
    obs.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => obs.disconnect();
  }, [title]);
  return (
    <div className="sa-page">
      <header className="sa-top">
        <div className="sa-brand">
          <span className="sa-logo" aria-hidden="true">
            S
          </span>
          <div>
            <h1 className="sa-title" lang={romanised ? "zh-Hans" : undefined}>
              {title}
              {romanised ? <span className="sa-romanised"> {romanised}</span> : null}
            </h1>
            {tagline ? <p className="sa-tagline">{tagline}</p> : null}
          </div>
        </div>
        <div className="sa-wallet">
          {network.id === "sepolia" ? <span className="sa-pill">Testnet</span> : null}
          {mode === "demo" ? (
            <span className="sa-pill sa-pill-warn">Demo</span>
          ) : address ? (
            <button
              type="button"
              className="sa-chip"
              onClick={mode === "privy" ? logout : undefined}
            >
              {short(address)}
            </button>
          ) : (
            <button type="button" className="sa-btn sa-btn-sm" disabled={!ready} onClick={login}>
              Sign in
            </button>
          )}
        </div>
      </header>
      <main className="sa-main">
        {children}
        {region.notes[app] ? <Notice>{region.notes[app]}</Notice> : null}
      </main>
      <footer className="sa-foot">
        <span>
          <strong>Settlement by Sera.cx</strong>. This app never holds your funds or keys.
        </span>
        <a
          href={`https://github.com/sera-cx/sera-agents/tree/main/apps/${repoPath}`}
          target="_blank"
          rel="noreferrer"
        >
          View code
        </a>
      </footer>
    </div>
  );
}

export function Button({
  variant = "primary",
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "quiet" }) {
  return <button type="button" className={`sa-btn sa-btn-${variant} ${className}`} {...rest} />;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`sa-card ${className}`}>{children}</section>;
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is passed in as children
    <label className="sa-field">
      <span className="sa-label">{label}</span>
      {children}
      {hint ? <span className="sa-hint">{hint}</span> : null}
    </label>
  );
}

export function TokenSelect({
  value,
  onChange,
  symbols,
  label = "Pay with",
}: {
  value: string;
  onChange: (s: string) => void;
  symbols: string[];
  label?: string;
}) {
  return (
    <Field label={label}>
      <select className="sa-input" value={value} onChange={(e) => onChange(e.target.value)}>
        {symbols.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function Notice({
  tone = "info",
  children,
}: {
  tone?: "info" | "error" | "ok";
  children: ReactNode;
}) {
  return <div className={`sa-notice sa-notice-${tone}`}>{children}</div>;
}

/** Quote summary the user reviews before signing. */
export function QuoteSummary({
  quote,
  from,
  to,
  amountOut,
}: {
  quote: SwapQuote | null;
  from: SeraToken;
  to: SeraToken;
  amountOut: bigint;
}) {
  const youPay = quote ? fromRaw(quote.route_params.maxInputAmount, from) : fromRaw(amountOut, to);
  const theyGet = fromRaw(amountOut, to);
  // Show the market rate before Sera's fixed network fee, which is listed separately.
  const qb = quote?.quote_breakdown;
  const rate = qb
    ? Number(fromRaw(qb.output_amount_before_gas, to)) /
      Number(fromRaw(qb.input_amount_before_gas, from))
    : Number(theyGet) / Number(youPay);
  return (
    <dl className="sa-quote">
      <div>
        <dt>You pay</dt>
        <dd>
          {money(youPay)} {from.symbol}
        </dd>
      </div>
      <div>
        <dt>They get</dt>
        <dd>
          {money(theyGet)} {to.symbol}
        </dd>
      </div>
      {quote ? (
        <>
          <div>
            <dt>Rate</dt>
            <dd>
              1 {from.symbol} = {rate.toFixed(4)} {to.symbol}
            </dd>
          </div>
          <div>
            <dt>Network fee</dt>
            <dd>
              {quote.fee_breakdown?.gas_cost_usd
                ? `$${quote.fee_breakdown.gas_cost_usd}`
                : "Included"}
            </dd>
          </div>
        </>
      ) : (
        <div>
          <dt>Route</dt>
          <dd>Direct transfer, needs a little ETH for gas</dd>
        </div>
      )}
    </dl>
  );
}

/** Progress line shown while a payment runs. */
export function PayProgress({ payment }: { payment: ReturnType<typeof usePayment> }) {
  const { step, error } = payment;
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!step) return null;
  if (step.kind === "done") {
    const r = step.result;
    return (
      <Notice tone="ok">
        Paid.{" "}
        {r.tradeId === "demo"
          ? "Demo mode: nothing was signed or sent."
          : r.tradeId
            ? `Sera trade ${short(r.tradeId)}.`
            : null}
      </Notice>
    );
  }
  return (
    <div className="sa-progress" aria-live="polite">
      <span className="sa-spinner" aria-hidden="true" />
      {stepLabel(step)}
    </div>
  );
}

/**
 * Everything between "here is what is owed" and "paid": pick a stablecoin,
 * see Sera's live quote, sign. Used by Split bills, Invoices and Send home.
 */
export function PayPanel({
  to,
  recipient,
  amountOut,
  payWith: payWithProp,
  defaultPayWith,
  cta = "Pay",
  onPaid,
  allowSameToken = true,
}: {
  to: SeraToken;
  recipient: `0x${string}`;
  amountOut: bigint;
  payWith?: string[];
  defaultPayWith?: string;
  cta?: string;
  onPaid?: (r: PayResult) => void;
  /** False for converting into your own wallet, where paying in the same token is a no-op. */
  allowSameToken?: boolean;
}) {
  const { tokens, mode, address, login, region } = useSera();
  const payWith = payWithProp ?? region.payWith;
  const payment = usePayment();
  // Converting first; paying in the same token is last because it needs ETH for gas.
  const options = Array.from(new Set(allowSameToken ? [...payWith, to.symbol] : payWith)).filter(
    (s) => tokens.some((t) => t.symbol === s) && (allowSameToken || s !== to.symbol),
  );
  const [fromSym, setFromSym] = useState(
    defaultPayWith ?? payWith.find((s) => allowSameToken || s !== to.symbol) ?? to.symbol,
  );
  const from = tokens.find((t) => t.symbol === fromSym);
  const [quote, setQuote] = useState<SwapQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [picked, setPicked] = useState(Boolean(defaultPayWith));
  const tried = useRef(new Set<string>());
  // Refs, so steering the fallback doesn't re-run the quote effect.
  const fallback = useRef({ picked, options });
  fallback.current = { picked, options };
  const { quote: getQuote, run } = payment;

  useEffect(() => {
    if (!from || amountOut <= 0n) return;
    let live = true;
    setQuote(null);
    setQuoteError(null);
    if (from.address.toLowerCase() === to.address.toLowerCase()) return;
    setQuoting(true);
    const req = { from, to, recipient, amountOut };
    const load = () =>
      getQuote(req)
        .then((q) => live && setQuote(q))
        .catch((e) => {
          if (!live) return;
          // Until the user picks, fall through to the next stablecoin Sera can quote.
          tried.current.add(from.symbol);
          const next = fallback.current.options.find((s) => !tried.current.has(s));
          if (
            !fallback.current.picked &&
            e instanceof SeraError &&
            e.code === "no_liquidity" &&
            next
          ) {
            setFromSym(next);
            return;
          }
          setQuoteError(friendlyError(e));
        })
        .finally(() => live && setQuoting(false));
    load();
    const t = setInterval(load, 30_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [from, to, recipient, amountOut, getQuote]);

  const busy = payment.step !== null && payment.step.kind !== "done";
  const done = payment.step?.kind === "done";
  const sameToken = from && from.address.toLowerCase() === to.address.toLowerCase();

  if (!from) return <Notice>Loading Sera tokens…</Notice>;
  return (
    <div className="sa-pay">
      <TokenSelect
        value={fromSym}
        onChange={(s) => {
          setPicked(true);
          setFromSym(s);
        }}
        symbols={options}
      />
      {quoteError ? (
        <Notice tone="error">{quoteError}</Notice>
      ) : quote || sameToken ? (
        <QuoteSummary quote={quote} from={from} to={to} amountOut={amountOut} />
      ) : (
        <div className="sa-progress">
          <span className="sa-spinner" aria-hidden="true" />
          {quoting ? "Getting Sera's rate" : "Enter an amount"}
        </div>
      )}
      <PayProgress payment={payment} />
      {!done ? (
        mode !== "demo" && !address ? (
          <Button className="sa-btn-block" onClick={login}>
            Sign in to pay
          </Button>
        ) : (
          <Button
            className="sa-btn-block"
            disabled={busy || (!quote && !sameToken) || amountOut <= 0n}
            onClick={async () => {
              const r = await run({ from, to, recipient, amountOut }, quote);
              if (r) onPaid?.(r);
            }}
          >
            {busy ? "Working…" : cta}
          </Button>
        )
      ) : null}
    </div>
  );
}
