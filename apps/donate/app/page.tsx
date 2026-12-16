"use client";
// Derma: a donation or tip page. Supporters give from any stablecoin; the
// cause receives one currency straight to its own wallet. Totals are read
// from on-chain transfers.
import {
  CURRENCY_SYMBOL,
  type DonationPage,
  fromRaw,
  money,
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
} from "@sera-apps/kit/react";
import { useState } from "react";

export default function Page() {
  const { plan, loaded } = useHashPlan("donate");
  return (
    <AppShell title="Derma" tagline="Accept donations in any stablecoin" repoPath="donate">
      {!loaded ? null : plan ? <Donate page={plan} /> : <NewPage />}
    </AppShell>
  );
}

function NewPage() {
  const { address, tokens, network } = useSera();
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [currency, setCurrency] = useState("MYR");
  const [presets, setPresets] = useState("10, 30, 50, 100");
  const [goal, setGoal] = useState("");
  const receive = tokenForCurrency(tokens, currency);
  const list = presets
    .split(",")
    .map((s) => s.trim())
    .filter((s) => Number(s) > 0)
    .slice(0, 6);
  return (
    <Card>
      <h2>Create a donation page</h2>
      <Field label="Name">
        <input
          className="sa-input"
          placeholder="Surau Taman Melati"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="What it's for">
        <textarea
          className="sa-input"
          rows={3}
          placeholder="Roof repairs before the monsoon."
          value={about}
          onChange={(e) => setAbout(e.target.value)}
        />
      </Field>
      <div className="sa-row">
        <Field label="Currency">
          <select
            className="sa-input"
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
          >
            {["MYR", "SGD", "USD", "IDR", "PHP"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Goal (optional)">
          <input
            className="sa-input"
            inputMode="decimal"
            placeholder="20000"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
          />
        </Field>
      </div>
      <Field label="Suggested amounts" hint="Comma separated">
        <input className="sa-input" value={presets} onChange={(e) => setPresets(e.target.value)} />
      </Field>
      {!receive ? (
        <Notice tone="error">Sera has no {currency} stablecoin on this network yet.</Notice>
      ) : null}
      <Button
        className="sa-btn-block"
        disabled={!address || !receive || !name.trim() || !list.length}
        onClick={async () => {
          const p: DonationPage = {
            kind: "donate",
            v: 1,
            name: name.trim(),
            about: about.trim(),
            payTo: address as string,
            currency,
            receive: receive?.symbol as string,
            presets: list,
            goal: Number(goal) > 0 ? goal : undefined,
            fromBlock: await currentBlock(network),
          };
          window.location.hash = planLink("", p).slice(2);
        }}
      >
        Create page
      </Button>
    </Card>
  );
}

function Donate({ page }: { page: DonationPage }) {
  const { tokens, address } = useSera();
  const [amount, setAmount] = useState(page.presets[1] ?? page.presets[0] ?? "");
  const to = tokens.find((t) => t.symbol === page.receive);
  const { items } = useReceipts(page.receive, page.payTo, page.fromBlock);
  const raised = to ? items.reduce((s, x) => s + Number(fromRaw(x.value, to)), 0) : 0;
  const sym = CURRENCY_SYMBOL[page.currency] ?? "";
  const owner = address?.toLowerCase() === page.payTo.toLowerCase();
  let out = 0n;
  try {
    out = to && Number(amount) > 0 ? toRaw(amount, to) : 0n;
  } catch {}
  const pct = page.goal ? Math.min(100, (raised / Number(page.goal)) * 100) : 0;
  return (
    <>
      <Card>
        <h2 style={{ font: '400 32px/1.1 "Instrument Serif", Georgia, serif' }}>{page.name}</h2>
        {page.about ? <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{page.about}</p> : null}
        <div className="sa-between">
          <span className="sa-num" style={{ fontSize: 22 }}>
            {sym}
            {money(raised)} raised
          </span>
          {page.goal ? (
            <span className="sa-sub">
              of {sym}
              {money(page.goal)}
            </span>
          ) : null}
        </div>
        {page.goal ? (
          <div className="sa-bar" role="img" aria-label={`${Math.round(pct)}% of goal`}>
            <span style={{ width: `${pct}%` }} />
          </div>
        ) : null}
        <p className="sa-sub">
          {items.length} donation{items.length === 1 ? "" : "s"} · goes to{" "}
          {shortAddress(page.payTo)}
        </p>
      </Card>
      {owner ? (
        <Card>
          <h3>Share your page</h3>
          <ShareLink url={window.location.href} title={page.name} />
        </Card>
      ) : to ? (
        <Card>
          <h2>Give</h2>
          <fieldset className="sa-chips">
            <legend className="sa-sr">Amount</legend>
            {page.presets.map((p) => (
              <button
                type="button"
                key={p}
                aria-pressed={amount === p}
                onClick={() => setAmount(p)}
              >
                {sym}
                {money(p, 0)}
              </button>
            ))}
          </fieldset>
          <Field label="Or another amount">
            <input
              className="sa-input"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          {out > 0n ? (
            <PayPanel
              key={amount}
              to={to}
              recipient={page.payTo as `0x${string}`}
              amountOut={out}
              cta={`Give ${sym}${money(amount)}`}
            />
          ) : null}
        </Card>
      ) : null}
    </>
  );
}
