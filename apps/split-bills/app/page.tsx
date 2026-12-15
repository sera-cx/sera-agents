"use client";
// Kongsi: split a bill. The person who paid makes a bill and shares a link;
// everyone else opens it, picks their name and pays their share in whatever
// stablecoin they hold. Sera converts it to the currency the payer wants back
// and settles straight to the payer's wallet.
import {
  CURRENCY_SYMBOL,
  findPayment,
  money,
  planLink,
  publicClient,
  readHashState,
  type SplitBill,
  splitEqually,
  tokenForCurrency,
  toRaw,
} from "@sera-apps/kit";
import {
  AppShell,
  Button,
  Card,
  Field,
  Notice,
  PayPanel,
  shortAddress,
  useSera,
} from "@sera-apps/kit/react";
import { useEffect, useMemo, useState } from "react";

const CURRENCIES = ["MYR", "USD", "SGD", "IDR", "PHP", "THB", "EUR"];

export default function Page() {
  const [bill, setBill] = useState<SplitBill | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const read = () => {
      const s = readHashState<SplitBill>();
      setBill(s?.kind === "split" ? s : null);
      setLoaded(true);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  return (
    <AppShell
      title="Kongsi"
      tagline="Split a bill, settle in any stablecoin"
      repoPath="split-bills"
    >
      {!loaded ? null : bill ? <BillView bill={bill} /> : <NewBill />}
    </AppShell>
  );
}

function NewBill() {
  const { address, network, tokens } = useSera();
  const [title, setTitle] = useState("");
  const [total, setTotal] = useState("");
  const [currency, setCurrency] = useState("MYR");
  const [names, setNames] = useState<string[]>(["Me", ""]);
  const [custom, setCustom] = useState(false);
  const [shares, setShares] = useState<string[]>([]);
  const [link, setLink] = useState<string | null>(null);

  const people = names.map((n) => n.trim()).filter(Boolean);
  const equal = useMemo(
    () => (Number(total) > 0 && people.length ? splitEqually(total, people.length) : []),
    [total, people.length],
  );
  const finalShares = custom ? people.map((_, i) => shares[i] ?? "0") : equal;
  const sum = finalShares.reduce((s, x) => s + Number(x || 0), 0);
  const balanced = Math.abs(sum - Number(total)) < 0.005;
  const receive = tokenForCurrency(tokens, currency);

  async function create() {
    if (!address || !receive) return;
    const fromBlock = await publicClient(network)
      .getBlockNumber()
      .then((b) => b.toString())
      .catch(() => undefined);
    const plan: SplitBill = {
      kind: "split",
      v: 1,
      title: title.trim() || "Shared bill",
      currency,
      payTo: address,
      receive: receive.symbol,
      people: people.map((name, i) => ({ name, share: finalShares[i] })),
      fromBlock,
    };
    setLink(planLink(window.location.origin + window.location.pathname, plan));
  }

  if (link) {
    return (
      <Card>
        <h2>Bill ready</h2>
        <p className="sa-sub" style={{ whiteSpace: "normal" }}>
          Send this link to the group. Each person picks their name and pays their share. You get{" "}
          {receive?.symbol} back in your wallet.
        </p>
        <input className="sa-input" readOnly value={link} onFocus={(e) => e.target.select()} />
        <div className="sa-row">
          <Button
            variant="ghost"
            onClick={() => {
              if (navigator.share) navigator.share({ title, url: link }).catch(() => {});
              else navigator.clipboard?.writeText(link);
            }}
          >
            Share link
          </Button>
          <Button onClick={() => (window.location.href = link)}>Open bill</Button>
        </div>
      </Card>
    );
  }

  return (
    <>
      <Card>
        <Field label="What was it for?">
          <input
            className="sa-input"
            placeholder="Dinner at Jalan Alor"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <div className="sa-row">
          <Field label="Total">
            <input
              className="sa-input"
              inputMode="decimal"
              placeholder="240.00"
              value={total}
              onChange={(e) => setTotal(e.target.value)}
            />
          </Field>
          <Field label="Currency">
            <select
              className="sa-input"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        </div>
      </Card>

      <Card>
        <div className="sa-between">
          <h2>Who's splitting</h2>
          <fieldset className="sa-seg">
            <legend className="sa-sr">Split type</legend>
            <button type="button" aria-pressed={!custom} onClick={() => setCustom(false)}>
              Equally
            </button>
            <button type="button" aria-pressed={custom} onClick={() => setCustom(true)}>
              Custom
            </button>
          </fieldset>
        </div>
        <ul className="sa-list">
          {names.map((n, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
            <li key={i}>
              <span className="sa-avatar" aria-hidden="true">
                {(n.trim()[0] ?? "?").toUpperCase()}
              </span>
              <input
                className="sa-input sa-grow"
                aria-label={`Person ${i + 1}`}
                placeholder="Name"
                value={n}
                onChange={(e) => setNames(names.map((x, j) => (j === i ? e.target.value : x)))}
              />
              {custom ? (
                <input
                  className="sa-input"
                  style={{ width: 110 }}
                  inputMode="decimal"
                  aria-label={`Share for ${n || `person ${i + 1}`}`}
                  value={shares[i] ?? ""}
                  onChange={(e) => {
                    const next = [...shares];
                    next[i] = e.target.value;
                    setShares(next);
                  }}
                />
              ) : (
                <span className="sa-num">
                  {n.trim() && equal[people.indexOf(n.trim())]
                    ? `${CURRENCY_SYMBOL[currency] ?? ""}${money(equal[people.indexOf(n.trim())])}`
                    : ""}
                </span>
              )}
            </li>
          ))}
        </ul>
        <Button variant="quiet" onClick={() => setNames([...names, ""])}>
          + Add person
        </Button>
        {custom && Number(total) > 0 && !balanced ? (
          <Notice tone="error">
            Shares add up to {money(sum)}, the bill is {money(total)}.
          </Notice>
        ) : null}
      </Card>

      {!receive ? (
        <Notice tone="error">Sera has no {currency} stablecoin on this network yet.</Notice>
      ) : null}
      <Button
        className="sa-btn-block"
        disabled={!address || !receive || people.length < 2 || !(Number(total) > 0) || !balanced}
        onClick={create}
      >
        Create bill
      </Button>
      {!address ? (
        <p className="sa-hint">Sign in so your share comes back to your wallet.</p>
      ) : null}
    </>
  );
}

function BillView({ bill }: { bill: SplitBill }) {
  const { tokens, address, network } = useSera();
  const [who, setWho] = useState<number | null>(null);
  const [received, setReceived] = useState<Set<number>>(new Set());
  const to = tokens.find((t) => t.symbol === bill.receive);
  const sym = CURRENCY_SYMBOL[bill.currency] ?? "";
  const isOwner = address?.toLowerCase() === bill.payTo.toLowerCase();
  const paidKey = `kongsi:${bill.payTo}:${bill.title}:${bill.fromBlock ?? ""}`;
  const [mine, setMine] = useState<number[]>([]);

  useEffect(() => {
    setMine(JSON.parse(localStorage.getItem(paidKey) ?? "[]"));
  }, [paidKey]);

  // The payer sees which shares have landed, read from on-chain transfers.
  useEffect(() => {
    if (!to || !bill.fromBlock) return;
    let live = true;
    (async () => {
      const got = new Set<number>();
      for (const [i, p] of bill.people.entries()) {
        if (p.share === "0" || i === 0) continue;
        const hit = await findPayment(
          network,
          to.address,
          bill.payTo as `0x${string}`,
          toRaw(p.share, to),
          BigInt(bill.fromBlock as string),
        ).catch(() => null);
        if (hit) got.add(i);
      }
      if (live) setReceived(got);
    })();
    return () => {
      live = false;
    };
  }, [bill, to, network]);

  const total = bill.people.reduce((s, p) => s + Number(p.share), 0);
  const person = who !== null ? bill.people[who] : null;

  return (
    <>
      <Card>
        <div className="sa-between">
          <div style={{ minWidth: 0 }}>
            <h2>{bill.title}</h2>
            <p className="sa-sub">
              Paid by {shortAddress(bill.payTo)} · back in {bill.receive}
            </p>
          </div>
          <span className="sa-num" style={{ fontSize: 20, flex: "none" }}>
            {sym}
            {money(total)}
          </span>
        </div>
        <ul className="sa-list">
          {bill.people.map((p, i) => {
            const paid = i === 0 || received.has(i) || mine.includes(i);
            return (
              <li key={p.name}>
                <span className="sa-avatar" aria-hidden="true">
                  {p.name[0]?.toUpperCase()}
                </span>
                <div className="sa-grow">
                  <div>{p.name}</div>
                  <div className="sa-sub">
                    {i === 0 ? "Paid the bill" : paid ? "Settled" : "Owes"}
                  </div>
                </div>
                <span className="sa-num">
                  {sym}
                  {money(p.share)}
                </span>
                {i !== 0 && !paid && !isOwner ? (
                  <Button
                    variant={who === i ? "primary" : "ghost"}
                    className="sa-btn-sm"
                    onClick={() => setWho(i)}
                  >
                    {who === i ? "Selected" : "That's me"}
                  </Button>
                ) : (
                  <span className={`sa-tag ${paid ? "sa-tag-ok" : ""}`}>
                    {paid ? "Paid" : "Open"}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      {isOwner ? (
        <Notice>
          This is your bill. Shares arrive in your wallet as {bill.receive} as people pay.
        </Notice>
      ) : person && to ? (
        <Card>
          <h2>
            Pay your share, {sym}
            {money(person.share)}
          </h2>
          <PayPanel
            to={to}
            recipient={bill.payTo as `0x${string}`}
            amountOut={toRaw(person.share, to)}
            cta={`Pay ${sym}${money(person.share)}`}
            onPaid={() => {
              const next = [...mine, who as number];
              setMine(next);
              localStorage.setItem(paidKey, JSON.stringify(next));
            }}
          />
        </Card>
      ) : !to ? (
        <Notice>Loading Sera tokens…</Notice>
      ) : (
        <Notice>Tap "That's me" next to your name to pay your share.</Notice>
      )}
      <Button variant="quiet" onClick={() => (window.location.href = window.location.pathname)}>
        Start a new bill
      </Button>
    </>
  );
}
