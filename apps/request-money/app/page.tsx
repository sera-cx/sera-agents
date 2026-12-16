"use client";
// Minta: ask anyone to pay you. Make a link or QR for a fixed amount or an
// open one; the payer pays from any stablecoin and you receive your currency.
import {
  CURRENCY_SYMBOL,
  fromRaw,
  money,
  type PaymentRequest,
  planLink,
  tokenForCurrency,
  toRaw,
} from "@sera-apps/kit";
import {
  AppShell,
  Button,
  Card,
  currentBlock,
  Field,
  Notice,
  PayPanel,
  ShareLink,
  shortAddress,
  useHashPlan,
  useReceipts,
  useSera,
  useStored,
} from "@sera-apps/kit/react";
import { useState } from "react";

const CURRENCIES = ["MYR", "SGD", "USD", "IDR", "PHP", "THB", "EUR"];

export default function Page() {
  const { plan, loaded } = useHashPlan("request");
  return (
    <AppShell title="Minta" tagline="Get paid with a link or QR" repoPath="request-money">
      {!loaded ? null : plan ? <PayRequest req={plan} /> : <NewRequest />}
    </AppShell>
  );
}

function NewRequest() {
  const { address, tokens, network } = useSera();
  const [name, setName] = useStored("minta:name", "");
  const [currency, setCurrency] = useStored("minta:currency", "MYR");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [made, setMade] = useState<PaymentRequest | null>(null);
  const receive = tokenForCurrency(tokens, currency);

  if (made) {
    const url = planLink(window.location.origin + window.location.pathname, made);
    return (
      <>
        <Card>
          <h3>{made.amount ? "Scan to pay" : "Scan to pay any amount"}</h3>
          <div className="sa-hero-amount">
            {made.amount
              ? `${CURRENCY_SYMBOL[made.currency] ?? ""}${money(made.amount)}`
              : made.currency}
          </div>
          {made.note ? <p className="sa-sub">{made.note}</p> : null}
          <ShareLink url={url} title={`Pay ${made.name}`} />
        </Card>
        <Received req={made} />
        <Button variant="quiet" onClick={() => setMade(null)}>
          New request
        </Button>
      </>
    );
  }

  return (
    <Card>
      <h2>Request money</h2>
      <Field label="Your name">
        <input
          className="sa-input"
          placeholder="Aina"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <div className="sa-row">
        <Field label="Amount" hint="Leave empty to let them choose">
          <input
            className="sa-input"
            inputMode="decimal"
            placeholder="50.00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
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
      <Field label="What for (optional)">
        <input
          className="sa-input"
          placeholder="Nasi lemak run"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      {!receive ? (
        <Notice tone="error">Sera has no {currency} stablecoin on this network yet.</Notice>
      ) : null}
      <Button
        className="sa-btn-block"
        disabled={!address || !receive || !name.trim() || (amount !== "" && !(Number(amount) > 0))}
        onClick={async () =>
          setMade({
            kind: "request",
            v: 1,
            name: name.trim(),
            payTo: address as string,
            currency,
            receive: receive?.symbol as string,
            amount: amount || undefined,
            note: note.trim() || undefined,
            fromBlock: await currentBlock(network),
          })
        }
      >
        Create link and QR
      </Button>
    </Card>
  );
}

function Received({ req }: { req: PaymentRequest }) {
  const { items, token } = useReceipts(req.receive, req.payTo, req.fromBlock);
  if (!token) return null;
  return (
    <Card>
      <h3>Received</h3>
      {items.length === 0 ? (
        <p className="sa-empty">Waiting for the first payment…</p>
      ) : (
        <ul className="sa-list">
          {items.map((x) => (
            <li key={x.txHash}>
              <div className="sa-grow">
                <div>From {shortAddress(x.from)}</div>
                <div className="sa-sub">Block {x.block.toString()}</div>
              </div>
              <span className="sa-num">
                {money(fromRaw(x.value, token))} {token.symbol}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function PayRequest({ req }: { req: PaymentRequest }) {
  const { tokens, address } = useSera();
  const [typed, setTyped] = useState("");
  const to = tokens.find((t) => t.symbol === req.receive);
  const amount = req.amount ?? typed;
  const sym = CURRENCY_SYMBOL[req.currency] ?? "";
  let amountOut = 0n;
  try {
    amountOut = to && Number(amount) > 0 ? toRaw(amount, to) : 0n;
  } catch {}
  const mine = address?.toLowerCase() === req.payTo.toLowerCase();
  return (
    <>
      <Card>
        <h3>{req.name} is asking for</h3>
        {req.amount ? (
          <div className="sa-hero-amount">
            {sym}
            {money(req.amount)}
          </div>
        ) : (
          <div className="sa-row" style={{ alignItems: "baseline" }}>
            <span className="sa-amount">{sym}</span>
            <input
              className="sa-input sa-amount"
              inputMode="decimal"
              placeholder="0"
              aria-label="Amount to pay"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
        )}
        {req.note ? <p style={{ margin: 0 }}>{req.note}</p> : null}
        <p className="sa-sub">
          Paid to {shortAddress(req.payTo)} in {req.receive}
        </p>
      </Card>
      {mine ? (
        <>
          <Notice>This is your request. Share the link or show the QR.</Notice>
          <Received req={req} />
        </>
      ) : to && amountOut > 0n ? (
        <Card>
          <PayPanel
            key={amount}
            to={to}
            recipient={req.payTo as `0x${string}`}
            amountOut={amountOut}
            cta={`Pay ${sym}${money(amount)}`}
          />
        </Card>
      ) : null}
    </>
  );
}
