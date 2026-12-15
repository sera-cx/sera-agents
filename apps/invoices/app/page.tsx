"use client";
// Invois: make an invoice, send the link, get paid in your currency. The
// payer can pay from any stablecoin; Sera converts and settles to you. Paid
// status is read from on-chain transfers, so there is no server.
import {
  CURRENCY_SYMBOL,
  findPayment,
  type Invoice,
  invoiceTotal,
  money,
  planLink,
  publicClient,
  readHashState,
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
import { useEffect, useState } from "react";

const CURRENCIES = ["MYR", "USD", "SGD", "IDR", "PHP", "THB", "EUR"];
const STORE = "invois:v1";

interface Saved {
  invoice: Invoice;
  createdAt: number;
}

/** Always rebuilt from the invoice on this origin, never read back from storage. */
const linkFor = (inv: Invoice) => planLink(window.location.origin + window.location.pathname, inv);

export default function Page() {
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const read = () => {
      const s = readHashState<Invoice>();
      setInvoice(s?.kind === "invoice" ? s : null);
      setLoaded(true);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  return (
    <AppShell title="Invois" tagline="Get paid in your currency" repoPath="invoices">
      {!loaded ? null : invoice ? <InvoiceView invoice={invoice} /> : <Issuer />}
    </AppShell>
  );
}

function useInvoiceStatus(invoice: Invoice) {
  const { tokens, network } = useSera();
  const [paid, setPaid] = useState<string | null>(null);
  const to = tokens.find((t) => t.symbol === invoice.receive);
  useEffect(() => {
    if (!to || !invoice.fromBlock) return;
    let live = true;
    const check = () =>
      findPayment(
        network,
        to.address,
        invoice.payTo as `0x${string}`,
        toRaw(invoiceTotal(invoice).toFixed(2), to),
        BigInt(invoice.fromBlock as string),
      )
        .then((hit) => live && hit && setPaid(hit.txHash))
        .catch(() => {});
    check();
    const t = setInterval(check, 20_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [invoice, to, network]);
  return { paid, to, setPaid };
}

function Issuer() {
  const { address, tokens, network } = useSera();
  const [saved, setSaved] = useState<Saved[]>([]);
  const [from, setFrom] = useState("");
  const [toName, setToName] = useState("");
  const [currency, setCurrency] = useState("MYR");
  const [due, setDue] = useState("");
  const [note, setNote] = useState("");
  const [items, setItems] = useState([{ description: "", quantity: 1, price: "" }]);
  const [made, setMade] = useState<string | null>(null);

  useEffect(() => {
    setSaved(JSON.parse(localStorage.getItem(STORE) ?? "[]"));
  }, []);

  const receive = tokenForCurrency(tokens, currency);
  const clean = items.filter((i) => i.description.trim() && Number(i.price) > 0);
  const total = invoiceTotal({ items: clean });
  const sym = CURRENCY_SYMBOL[currency] ?? "";

  async function create() {
    if (!address || !receive) return;
    const fromBlock = await publicClient(network)
      .getBlockNumber()
      .then((b) => b.toString())
      .catch(() => undefined);
    const inv: Invoice = {
      kind: "invoice",
      v: 1,
      number: `INV-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${saved.length + 1}`,
      from: from.trim(),
      to: toName.trim(),
      currency,
      receive: receive.symbol,
      payTo: address,
      items: clean,
      due: due || undefined,
      note: note.trim() || undefined,
      fromBlock,
    };
    const link = linkFor(inv);
    const next = [{ invoice: inv, createdAt: Date.now() }, ...saved];
    setSaved(next);
    localStorage.setItem(STORE, JSON.stringify(next));
    setMade(link);
  }

  if (made) {
    return (
      <Card>
        <h2>Invoice ready</h2>
        <p className="sa-sub" style={{ whiteSpace: "normal" }}>
          Send this link. Your client can pay from any stablecoin and you receive {receive?.symbol}.
        </p>
        <input className="sa-input" readOnly value={made} onFocus={(e) => e.target.select()} />
        <div className="sa-row">
          <Button
            variant="ghost"
            onClick={() => {
              if (navigator.share) navigator.share({ url: made }).catch(() => {});
              else navigator.clipboard?.writeText(made);
            }}
          >
            Share link
          </Button>
          <Button onClick={() => (window.location.href = made)}>View invoice</Button>
        </div>
        <Button variant="quiet" onClick={() => setMade(null)}>
          Back to invoices
        </Button>
      </Card>
    );
  }

  return (
    <>
      <Card>
        <h2>New invoice</h2>
        <div className="sa-row">
          <Field label="From">
            <input
              className="sa-input"
              placeholder="Your business"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </Field>
          <Field label="Bill to">
            <input
              className="sa-input"
              placeholder="Client"
              value={toName}
              onChange={(e) => setToName(e.target.value)}
            />
          </Field>
        </div>
        {items.map((it, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
          <div className="sa-row" key={i}>
            <Field label={i === 0 ? "Item" : ""}>
              <input
                className="sa-input"
                placeholder="Logo design"
                aria-label={`Item ${i + 1}`}
                value={it.description}
                onChange={(e) =>
                  setItems(
                    items.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)),
                  )
                }
              />
            </Field>
            <Field label={i === 0 ? "Qty" : ""}>
              <input
                className="sa-input"
                style={{ maxWidth: 70 }}
                inputMode="numeric"
                aria-label={`Quantity ${i + 1}`}
                value={it.quantity}
                onChange={(e) =>
                  setItems(
                    items.map((x, j) =>
                      j === i ? { ...x, quantity: Number(e.target.value) || 0 } : x,
                    ),
                  )
                }
              />
            </Field>
            <Field label={i === 0 ? `Price (${currency})` : ""}>
              <input
                className="sa-input"
                inputMode="decimal"
                placeholder="0.00"
                aria-label={`Price ${i + 1}`}
                value={it.price}
                onChange={(e) =>
                  setItems(items.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))
                }
              />
            </Field>
          </div>
        ))}
        <Button
          variant="quiet"
          onClick={() => setItems([...items, { description: "", quantity: 1, price: "" }])}
        >
          + Add item
        </Button>
        <div className="sa-row">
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
          <Field label="Due">
            <input
              className="sa-input"
              type="date"
              value={due}
              onChange={(e) => setDue(e.target.value)}
            />
          </Field>
        </div>
        <Field label="Note (optional)">
          <input
            className="sa-input"
            placeholder="Thank you!"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <div className="sa-between">
          <span className="sa-label">Total</span>
          <span className="sa-num" style={{ fontSize: 22 }}>
            {sym}
            {money(total)}
          </span>
        </div>
        {!receive ? (
          <Notice tone="error">Sera has no {currency} stablecoin on this network yet.</Notice>
        ) : null}
        <Button
          className="sa-btn-block"
          disabled={!address || !receive || !clean.length || !from.trim() || !toName.trim()}
          onClick={create}
        >
          Create invoice
        </Button>
      </Card>

      {saved.length ? (
        <Card>
          <h3>Your invoices</h3>
          <ul className="sa-list">
            {saved.map((s) => (
              <SavedRow key={`${s.invoice.number}-${s.createdAt}`} saved={s} />
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  );
}

function SavedRow({ saved }: { saved: Saved }) {
  const { paid } = useInvoiceStatus(saved.invoice);
  const inv = saved.invoice;
  return (
    <li>
      <div className="sa-grow">
        <a href={linkFor(inv)}>{inv.to}</a>
        <div className="sa-sub">{inv.number}</div>
      </div>
      <span className="sa-num">
        {CURRENCY_SYMBOL[inv.currency] ?? ""}
        {money(invoiceTotal(inv))}
      </span>
      <span className={`sa-tag ${paid ? "sa-tag-ok" : ""}`}>{paid ? "Paid" : "Open"}</span>
    </li>
  );
}

function InvoiceView({ invoice }: { invoice: Invoice }) {
  const { address, network } = useSera();
  const { paid, to, setPaid } = useInvoiceStatus(invoice);
  const total = invoiceTotal(invoice);
  const sym = CURRENCY_SYMBOL[invoice.currency] ?? "";
  const isIssuer = address?.toLowerCase() === invoice.payTo.toLowerCase();
  return (
    <>
      <Card>
        <div className="sa-between">
          <div>
            <h3>{invoice.number}</h3>
            <h2 style={{ marginTop: 4 }}>{invoice.from}</h2>
            <p className="sa-sub">Billed to {invoice.to}</p>
          </div>
          <span className={`sa-tag ${paid ? "sa-tag-ok" : ""}`}>{paid ? "Paid" : "Due"}</span>
        </div>
        <ul className="sa-list">
          {invoice.items.map((it) => (
            <li key={it.description}>
              <div className="sa-grow">
                <div>{it.description}</div>
                <div className="sa-sub">
                  {it.quantity} × {sym}
                  {money(it.price)}
                </div>
              </div>
              <span className="sa-num">
                {sym}
                {money(it.quantity * Number(it.price))}
              </span>
            </li>
          ))}
        </ul>
        <div className="sa-between">
          <span className="sa-label">Total</span>
          <span className="sa-num" style={{ fontSize: 24 }}>
            {sym}
            {money(total)}
          </span>
        </div>
        <p className="sa-sub">
          {invoice.due ? `Due ${invoice.due} · ` : ""}Paid to {shortAddress(invoice.payTo)} in{" "}
          {invoice.receive}
        </p>
        {invoice.note ? <p style={{ margin: 0 }}>{invoice.note}</p> : null}
      </Card>
      {paid ? (
        <Notice tone="ok">
          Paid.{" "}
          <a href={`${network.explorer}/tx/${paid}`} target="_blank" rel="noreferrer">
            View transaction
          </a>
        </Notice>
      ) : isIssuer ? (
        <Notice>This is your invoice. It turns to Paid when the money lands in your wallet.</Notice>
      ) : to ? (
        <Card>
          <h2>Pay this invoice</h2>
          <PayPanel
            to={to}
            recipient={invoice.payTo as `0x${string}`}
            amountOut={toRaw(total.toFixed(2), to)}
            cta={`Pay ${sym}${money(total)}`}
            onPaid={(r) => r.txHash && setPaid(r.txHash)}
          />
        </Card>
      ) : (
        <Notice>Loading Sera tokens…</Notice>
      )}
    </>
  );
}
