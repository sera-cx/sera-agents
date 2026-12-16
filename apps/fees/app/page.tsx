"use client";
// Yuran: pay school, tuition or exam fees in the institution's currency,
// with the reference they need and a receipt you can print or save as PDF.
// The institution makes a fee link; parents pay from any stablecoin.
import {
  CURRENCY_SYMBOL,
  type FeeBill,
  money,
  planLink,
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
  ShareLink,
  shortAddress,
  useHashPlan,
  useSera,
} from "@sera-apps/kit/react";
import { useState } from "react";

export default function Page() {
  const { plan, loaded } = useHashPlan("fee");
  return (
    <AppShell title="Yuran" tagline="Pay fees, get a receipt" repoPath="fees">
      {!loaded ? null : plan ? <PayFee bill={plan} /> : <NewBill />}
    </AppShell>
  );
}

function NewBill() {
  const { address, tokens } = useSera();
  const [institution, setInstitution] = useState("");
  const [currency, setCurrency] = useState("SGD");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [student, setStudent] = useState("");
  const [description, setDescription] = useState("");
  const [due, setDue] = useState("");
  const [made, setMade] = useState<FeeBill | null>(null);
  const receive = tokenForCurrency(tokens, currency);

  if (made) {
    return (
      <Card>
        <h2>Fee link ready</h2>
        <p className="sa-sub">
          Send it to the parent or student. They pay from any stablecoin; you receive {made.receive}
          .
        </p>
        <ShareLink
          url={planLink(window.location.origin + window.location.pathname, made)}
          title={`${made.institution} fees`}
        />
        <Button variant="quiet" onClick={() => setMade(null)}>
          New fee
        </Button>
      </Card>
    );
  }

  return (
    <Card>
      <h2>Request a fee payment</h2>
      <Field label="Institution">
        <input
          className="sa-input"
          placeholder="Raffles Tuition Centre"
          value={institution}
          onChange={(e) => setInstitution(e.target.value)}
        />
      </Field>
      <div className="sa-row">
        <Field label="Amount">
          <input
            className="sa-input"
            inputMode="decimal"
            placeholder="1200"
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
            {["SGD", "MYR", "USD", "AUD", "GBP", "EUR", "IDR"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
      </div>
      <div className="sa-row">
        <Field label="Reference">
          <input
            className="sa-input"
            placeholder="T1-2027-0412"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </Field>
        <Field label="Student (optional)">
          <input
            className="sa-input"
            value={student}
            onChange={(e) => setStudent(e.target.value)}
          />
        </Field>
      </div>
      <Field label="For (optional)">
        <input
          className="sa-input"
          placeholder="Term 1 tuition"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </Field>
      <Field label="Due (optional)">
        <input
          className="sa-input"
          type="date"
          value={due}
          onChange={(e) => setDue(e.target.value)}
        />
      </Field>
      {!receive ? (
        <Notice tone="error">Sera has no {currency} stablecoin on this network yet.</Notice>
      ) : null}
      <Button
        className="sa-btn-block"
        disabled={
          !address || !receive || !institution.trim() || !(Number(amount) > 0) || !reference.trim()
        }
        onClick={() =>
          setMade({
            kind: "fee",
            v: 1,
            institution: institution.trim(),
            payTo: address as string,
            currency,
            receive: receive?.symbol as string,
            amount,
            reference: reference.trim(),
            student: student.trim() || undefined,
            description: description.trim() || undefined,
            due: due || undefined,
          })
        }
      >
        Create fee link
      </Button>
    </Card>
  );
}

function PayFee({ bill }: { bill: FeeBill }) {
  const { tokens, network } = useSera();
  const [receipt, setReceipt] = useState<{ id?: string; tx?: string; at: string } | null>(null);
  const to = tokens.find((t) => t.symbol === bill.receive);
  const sym = CURRENCY_SYMBOL[bill.currency] ?? "";
  return (
    <>
      <Card className={receipt ? "sa-receipt" : ""}>
        <div className="sa-between">
          <h3>{receipt ? "Receipt" : "Fee due"}</h3>
          <span className={`sa-tag ${receipt ? "sa-tag-ok" : ""}`}>
            {receipt ? "Paid" : "Unpaid"}
          </span>
        </div>
        <h2>{bill.institution}</h2>
        <div className="sa-hero-amount">
          {sym}
          {money(bill.amount)}
        </div>
        <dl className="sa-quote">
          <div>
            <dt>Reference</dt>
            <dd>{bill.reference}</dd>
          </div>
          {bill.student ? (
            <div>
              <dt>Student</dt>
              <dd>{bill.student}</dd>
            </div>
          ) : null}
          {bill.description ? (
            <div>
              <dt>For</dt>
              <dd>{bill.description}</dd>
            </div>
          ) : null}
          {bill.due && !receipt ? (
            <div>
              <dt>Due</dt>
              <dd>{bill.due}</dd>
            </div>
          ) : null}
          <div>
            <dt>Paid to</dt>
            <dd>
              {shortAddress(bill.payTo)} in {bill.receive}
            </dd>
          </div>
          {receipt ? (
            <>
              <div>
                <dt>Paid on</dt>
                <dd>{new Date(receipt.at).toLocaleString("en-GB")}</dd>
              </div>
              <div>
                <dt>Sera reference</dt>
                <dd style={{ wordBreak: "break-all" }}>{receipt.id ?? receipt.tx ?? "–"}</dd>
              </div>
            </>
          ) : null}
        </dl>
        {receipt?.tx ? (
          <a
            className="sa-noprint"
            href={`${network.explorer}/tx/${receipt.tx}`}
            target="_blank"
            rel="noreferrer"
          >
            View transaction
          </a>
        ) : null}
      </Card>
      {receipt ? (
        <Button className="sa-btn-block sa-noprint" variant="ghost" onClick={() => window.print()}>
          Print or save receipt
        </Button>
      ) : to ? (
        <Card className="sa-noprint">
          <PayPanel
            to={to}
            recipient={bill.payTo as `0x${string}`}
            amountOut={toRaw(bill.amount, to)}
            payWith={["USDT", "USDC", "MYRT", "XSGD"]}
            cta={`Pay ${sym}${money(bill.amount)}`}
            onPaid={(r) =>
              setReceipt({
                id: r.tradeId,
                tx: r.txHash,
                at: new Date().toISOString(),
              })
            }
          />
        </Card>
      ) : null}
    </>
  );
}
