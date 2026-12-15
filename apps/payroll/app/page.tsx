"use client";
// Gaji: payroll for small teams. Keep a team list with what each person is
// paid and in which currency, pick a payday, and on payday pay everyone from
// one stablecoin. Each payment is a Sera Intent the employer signs; Sera
// converts and settles to each person's wallet.
//
// For payroll operators (EOR, multi-client, payslips, fiat off-ramps) use the
// full open-source client instead: https://github.com/sera-cx/sera-payroll
import {
  CURRENCY_SYMBOL,
  fromRaw,
  money,
  nextPayday,
  type PayrollPlan,
  readHashState,
  type SwapQuote,
  tokenForCurrency,
  toRaw,
} from "@sera-apps/kit";
import {
  AppShell,
  Button,
  Card,
  Field,
  Notice,
  shortAddress,
  stepLabel,
  usePayment,
  useSera,
} from "@sera-apps/kit/react";
import { useEffect, useMemo, useState } from "react";
import { isAddress } from "viem";

type Person = PayrollPlan["people"][number];
const STORE = "gaji:v1";
const CURRENCIES = ["MYR", "USD", "SGD", "IDR", "PHP", "INR", "THB", "VND", "EUR"];

const blank: PayrollPlan = {
  kind: "payroll",
  v: 1,
  team: "My team",
  payday: 25,
  payWith: "USDC",
  people: [],
};

export default function Page() {
  const [plan, setPlan] = useState<PayrollPlan>(blank);
  const [incoming, setIncoming] = useState<PayrollPlan | null>(null);
  const [view, setView] = useState<"team" | "run">("team");

  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(STORE) ?? "null");
      if (s?.kind === "payroll") setPlan(s);
    } catch {}
    const h = readHashState<PayrollPlan>();
    if (h?.kind === "payroll") setIncoming(h);
  }, []);

  const save = (p: PayrollPlan) => {
    setPlan(p);
    localStorage.setItem(STORE, JSON.stringify(p));
  };

  const payday = nextPayday(plan.payday);
  const daysLeft = Math.round(
    (payday.getTime() -
      Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate())) /
      86_400_000,
  );

  return (
    <AppShell title="Gaji" tagline="Pay your team in their own currency" repoPath="payroll">
      {incoming ? (
        <Card>
          <h2>Review this payroll plan</h2>
          <p className="sa-sub" style={{ whiteSpace: "normal" }}>
            {incoming.people.length} people, paid on day {incoming.payday} of each month from{" "}
            {incoming.payWith}. Nothing is paid until you run payroll and sign.
          </p>
          <TeamList people={incoming.people} />
          <div className="sa-row">
            <Button
              variant="ghost"
              onClick={() => {
                setIncoming(null);
                window.history.replaceState(null, "", window.location.pathname);
              }}
            >
              Discard
            </Button>
            <Button
              onClick={() => {
                save(incoming);
                setIncoming(null);
                window.history.replaceState(null, "", window.location.pathname);
              }}
            >
              Use this plan
            </Button>
          </div>
        </Card>
      ) : null}

      <Card>
        <div className="sa-between">
          <div>
            <h3>Next payday</h3>
            <div className="sa-title" style={{ fontSize: 30 }}>
              {payday.toLocaleDateString("en-GB", {
                day: "numeric",
                month: "long",
                timeZone: "UTC",
              })}
            </div>
            <p className="sa-sub">
              {daysLeft === 0 ? "Today" : `In ${daysLeft} day${daysLeft === 1 ? "" : "s"}`} ·{" "}
              {plan.people.length} people
            </p>
          </div>
          <Button
            variant="ghost"
            className="sa-btn-sm"
            onClick={() => downloadReminder(plan)}
            disabled={!plan.people.length}
          >
            Add to calendar
          </Button>
        </div>
        <fieldset className="sa-seg">
          <legend className="sa-sr">View</legend>
          <button type="button" aria-pressed={view === "team"} onClick={() => setView("team")}>
            Team
          </button>
          <button
            type="button"
            aria-pressed={view === "run"}
            onClick={() => setView("run")}
            disabled={!plan.people.length}
          >
            Run payroll
          </button>
        </fieldset>
      </Card>

      {view === "team" ? <TeamEditor plan={plan} onChange={save} /> : <RunPayroll plan={plan} />}
    </AppShell>
  );
}

function TeamList({ people }: { people: Person[] }) {
  return (
    <ul className="sa-list">
      {people.map((p) => (
        <li key={p.address + p.name}>
          <span className="sa-avatar" aria-hidden="true">
            {p.name[0]?.toUpperCase()}
          </span>
          <div className="sa-grow">
            <div>{p.name}</div>
            <div className="sa-sub">{shortAddress(p.address)}</div>
          </div>
          <span className="sa-num">
            {CURRENCY_SYMBOL[p.currency] ?? ""}
            {money(p.amount)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function TeamEditor({ plan, onChange }: { plan: PayrollPlan; onChange: (p: PayrollPlan) => void }) {
  const [adding, setAdding] = useState(plan.people.length === 0);
  const [draft, setDraft] = useState<Person>({
    name: "",
    address: "",
    currency: "MYR",
    amount: "",
  });
  const valid = draft.name.trim() && isAddress(draft.address) && Number(draft.amount) > 0;
  return (
    <>
      <Card>
        <div className="sa-between">
          <h2>{plan.team}</h2>
          <Button variant="quiet" onClick={() => setAdding(true)}>
            + Add person
          </Button>
        </div>
        {plan.people.length ? (
          <ul className="sa-list">
            {plan.people.map((p, i) => (
              <li key={p.address + p.name}>
                <span className="sa-avatar" aria-hidden="true">
                  {p.name[0]?.toUpperCase()}
                </span>
                <div className="sa-grow">
                  <div>{p.name}</div>
                  <div className="sa-sub">
                    Gets {p.receive ?? p.currency} · {shortAddress(p.address)}
                  </div>
                </div>
                <span className="sa-num">
                  {CURRENCY_SYMBOL[p.currency] ?? ""}
                  {money(p.amount)}
                </span>
                <Button
                  variant="quiet"
                  aria-label={`Remove ${p.name}`}
                  onClick={() =>
                    onChange({ ...plan, people: plan.people.filter((_, j) => j !== i) })
                  }
                >
                  ✕
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="sa-empty">No one on the team yet.</p>
        )}
        {adding ? (
          <div className="sa-pay">
            <div className="sa-row">
              <Field label="Name">
                <input
                  className="sa-input"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </Field>
              <Field label="Monthly pay">
                <input
                  className="sa-input"
                  inputMode="decimal"
                  placeholder="3,500"
                  value={draft.amount}
                  onChange={(e) => setDraft({ ...draft, amount: e.target.value.replace(/,/g, "") })}
                />
              </Field>
            </div>
            <div className="sa-row">
              <Field label="Wallet">
                <input
                  className="sa-input"
                  placeholder="0x…"
                  autoCapitalize="off"
                  spellCheck={false}
                  value={draft.address}
                  onChange={(e) => setDraft({ ...draft, address: e.target.value.trim() })}
                />
              </Field>
              <Field label="Paid in">
                <select
                  className="sa-input"
                  value={draft.currency}
                  onChange={(e) => setDraft({ ...draft, currency: e.target.value })}
                >
                  {CURRENCIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="sa-row">
              <Button variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
              <Button
                disabled={!valid}
                onClick={() => {
                  onChange({
                    ...plan,
                    people: [...plan.people, { ...draft, name: draft.name.trim() }],
                  });
                  setDraft({ name: "", address: "", currency: draft.currency, amount: "" });
                  setAdding(false);
                }}
              >
                Add
              </Button>
            </div>
          </div>
        ) : null}
      </Card>
      <Card>
        <div className="sa-row">
          <Field label="Payday (day of month)">
            <select
              className="sa-input"
              value={plan.payday}
              onChange={(e) => onChange({ ...plan, payday: Number(e.target.value) })}
            >
              {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Pay from">
            <select
              className="sa-input"
              value={plan.payWith}
              onChange={(e) => onChange({ ...plan, payWith: e.target.value })}
            >
              {["USDC", "USDT", "MYRT", "XSGD"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
        </div>
        <p className="sa-hint">Short months pay on their last day.</p>
      </Card>
    </>
  );
}

type RowState = {
  quote?: SwapQuote | null;
  error?: string;
  status: "idle" | "quoting" | "ready" | "paying" | "paid" | "failed";
};

function RunPayroll({ plan }: { plan: PayrollPlan }) {
  const { tokens, mode, address, login } = useSera();
  const payment = usePayment();
  const from = tokens.find((t) => t.symbol === plan.payWith);
  const rows = useMemo(
    () =>
      plan.people.map((p) => {
        const to = p.receive
          ? tokens.find((t) => t.symbol === p.receive)
          : tokenForCurrency(tokens, p.currency);
        return { p, to, amountOut: to ? toRaw(p.amount, to) : 0n };
      }),
    [plan, tokens],
  );
  const [state, setState] = useState<RowState[]>([]);
  const [running, setRunning] = useState(false);

  // Quote every payment up front so the employer sees the full cost.
  useEffect(() => {
    if (!from || !tokens.length) return;
    let live = true;
    setState(rows.map(() => ({ status: "quoting" })));
    rows.forEach(async (r, i) => {
      const set = (s: RowState) =>
        live && setState((prev) => prev.map((x, j) => (j === i ? s : x)));
      if (!r.to)
        return set({ status: "failed", error: `No ${r.p.currency} stablecoin on Sera here` });
      try {
        const quote = await payment.quote({
          from,
          to: r.to,
          recipient: r.p.address as `0x${string}`,
          amountOut: r.amountOut,
        });
        set({ status: "ready", quote });
      } catch (e) {
        set({ status: "failed", error: e instanceof Error ? e.message : String(e) });
      }
    });
    return () => {
      live = false;
    };
  }, [rows, from, tokens.length, payment.quote]);

  const totalIn = state.reduce((s, x, i) => {
    if (x.status !== "ready" && x.status !== "paid") return s;
    return s + (x.quote ? BigInt(x.quote.route_params.maxInputAmount) : rows[i].amountOut);
  }, 0n);
  const ready = state.filter((s) => s.status === "ready").length;

  async function runAll() {
    if (!from) return;
    setRunning(true);
    for (const [i, r] of rows.entries()) {
      if (state[i]?.status !== "ready" || !r.to) continue;
      setState((prev) => prev.map((x, j) => (j === i ? { ...x, status: "paying" } : x)));
      // Re-quote at signing time; the review quote may be minutes old.
      const res = await payment.run({
        from,
        to: r.to,
        recipient: r.p.address as `0x${string}`,
        amountOut: r.amountOut,
      });
      setState((prev) =>
        prev.map((x, j) =>
          j === i
            ? { ...x, status: res ? "paid" : "failed", error: res ? undefined : "Not paid" }
            : x,
        ),
      );
      if (!res) break;
    }
    setRunning(false);
  }

  if (!from) return <Notice>Loading Sera tokens…</Notice>;
  return (
    <Card>
      <h2>Pay {plan.people.length} people</h2>
      <ul className="sa-list">
        {rows.map((r, i) => {
          const s = state[i];
          return (
            <li key={r.p.address + r.p.name}>
              <span className="sa-avatar" aria-hidden="true">
                {r.p.name[0]?.toUpperCase()}
              </span>
              <div className="sa-grow">
                <div>{r.p.name}</div>
                <div className="sa-sub">
                  {s?.status === "failed"
                    ? s.error
                    : s?.quote
                      ? `${money(fromRaw(s.quote.route_params.maxInputAmount, from))} ${from.symbol}`
                      : s?.status === "quoting"
                        ? "Getting rate…"
                        : `Direct ${from.symbol} transfer`}
                </div>
              </div>
              <span className="sa-num">
                {CURRENCY_SYMBOL[r.p.currency] ?? ""}
                {money(r.p.amount)}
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
          <dd>One per person</dd>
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
          Sign in to run payroll
        </Button>
      ) : (
        <Button className="sa-btn-block" disabled={running || ready === 0} onClick={runAll}>
          {running
            ? "Paying…"
            : ready === 0 && state.some((x) => x.status === "paid")
              ? "Payroll done"
              : `Pay ${ready} ${ready === 1 ? "person" : "people"}`}
        </Button>
      )}
    </Card>
  );
}

/** Monthly calendar reminder (.ics) for payday. Sera has no recurring payments, so payday is a reminder to run payroll. */
function downloadReminder(plan: PayrollPlan) {
  const d = nextPayday(plan.payday);
  const ymd = d.toISOString().slice(0, 10).replace(/-/g, "");
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Sera//Gaji//EN",
    "BEGIN:VEVENT",
    `UID:gaji-${ymd}@sera`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
    `DTSTART;VALUE=DATE:${ymd}`,
    `RRULE:FREQ=MONTHLY;BYMONTHDAY=${plan.payday === 31 ? "-1" : plan.payday}`,
    `SUMMARY:Payday: run Gaji for ${plan.team}`,
    `DESCRIPTION:Open Gaji and run payroll for ${plan.people.length} people.`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  a.download = "gaji-payday.ics";
  a.click();
}
