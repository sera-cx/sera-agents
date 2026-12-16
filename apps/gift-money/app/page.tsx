"use client";
// Duit Raya: send festive gift money (duit raya, ang pao, Deepavali packets)
// to family and friends, each in their own currency. After each gift lands,
// share a greeting card link with that person.
import { CURRENCY_SYMBOL, type GiftCard, type GiftRun, money, planLink } from "@sera-apps/kit";
import {
  AppShell,
  BatchPay,
  type BatchRow,
  Button,
  Card,
  Field,
  ShareLink,
  useHashPlan,
  useSera,
  useStored,
} from "@sera-apps/kit/react";
import { useEffect, useMemo, useState } from "react";
import { isAddress } from "viem";

const OCCASIONS: { name: string; greeting: string; color: string }[] = [
  { name: "Hari Raya", greeting: "Selamat Hari Raya, maaf zahir dan batin", color: "#0f7a3d" },
  {
    name: "Chinese New Year",
    greeting: "Gong xi fa cai, wishing you a prosperous year",
    color: "#b3261e",
  },
  { name: "Deepavali", greeting: "Happy Deepavali, may light fill your home", color: "#a35200" },
  { name: "Christmas", greeting: "Merry Christmas and a happy new year", color: "#1f5130" },
  { name: "Birthday", greeting: "Happy birthday", color: "#4c3a9e" },
  { name: "Wedding", greeting: "Congratulations on your wedding", color: "#7a4b3a" },
];

type Person = GiftRun["people"][number];

export default function Page() {
  const { plan: run } = useHashPlan("gift");
  const { plan: card, loaded } = useHashPlan("gift-card");
  return (
    <AppShell title="Duit Raya" tagline="Gift money, in their currency" repoPath="gift-money">
      {!loaded ? null : card ? <CardView card={card} /> : <Sender incoming={run} />}
    </AppShell>
  );
}

function Sender({ incoming }: { incoming: GiftRun | null }) {
  const { address } = useSera();
  const [occasion, setOccasion] = useState(OCCASIONS[0].name);
  const [from, setFrom] = useStored("duitraya:from", "");
  const [message, setMessage] = useState(OCCASIONS[0].greeting);
  const [payWith, setPayWith] = useState("USDT");
  const [people, setPeople] = useStored<Person[]>("duitraya:people", []);
  const [draft, setDraft] = useState<Person>({
    name: "",
    address: "",
    currency: "MYR",
    amount: "50",
  });
  const [stage, setStage] = useState<"edit" | "send">("edit");
  const [cards, setCards] = useState<GiftCard[]>([]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: load the shared plan once
  useEffect(() => {
    if (!incoming) return;
    setOccasion(incoming.occasion);
    setFrom(incoming.from);
    setMessage(incoming.message);
    setPayWith(incoming.payWith);
    setPeople(incoming.people);
    window.history.replaceState(null, "", window.location.pathname);
  }, [incoming]);

  const rows: BatchRow[] = useMemo(
    () =>
      people.map((p) => ({
        name: p.name,
        address: p.address,
        currency: p.currency,
        amount: p.amount,
      })),
    [people],
  );
  const valid =
    draft.name.trim() && isAddress(draft.address, { strict: false }) && Number(draft.amount) > 0;

  if (stage === "send") {
    return (
      <>
        <Card>
          <div className="sa-between">
            <h2>{occasion} gifts</h2>
            <Button variant="quiet" onClick={() => setStage("edit")}>
              Edit
            </Button>
          </div>
          <BatchPay
            rows={rows}
            payWith={payWith}
            cta="Send"
            onRowPaid={(row, r) =>
              setCards((c) => [
                ...c,
                {
                  kind: "gift-card",
                  v: 1,
                  occasion,
                  from: from || "Someone who cares",
                  to: row.name,
                  message,
                  amount: row.amount,
                  currency: row.currency,
                  tx: r.txHash,
                },
              ])
            }
          />
        </Card>
        {cards.map((c) => (
          <Card key={c.to + c.amount}>
            <h3>Greeting for {c.to}</h3>
            <ShareLink
              url={planLink(window.location.origin + window.location.pathname, c)}
              title={`${c.occasion} from ${c.from}`}
              qr={false}
            />
          </Card>
        ))}
      </>
    );
  }

  return (
    <>
      <Card>
        <fieldset className="sa-chips">
          <legend className="sa-sr">Occasion</legend>
          {OCCASIONS.map((o) => (
            <button
              type="button"
              key={o.name}
              aria-pressed={occasion === o.name}
              onClick={() => {
                setOccasion(o.name);
                setMessage(o.greeting);
              }}
            >
              {o.name}
            </button>
          ))}
        </fieldset>
        <div className="sa-row">
          <Field label="From">
            <input
              className="sa-input"
              placeholder="Pak Long"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </Field>
          <Field label="Send from">
            <select
              className="sa-input"
              value={payWith}
              onChange={(e) => setPayWith(e.target.value)}
            >
              {["USDT", "USDC", "MYRT", "XSGD"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Message">
          <input
            className="sa-input"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </Field>
      </Card>
      <Card>
        <h2>Who gets a packet</h2>
        {people.length ? (
          <ul className="sa-list">
            {people.map((p, i) => (
              <li key={p.address + p.name}>
                <span className="sa-avatar" aria-hidden="true">
                  {p.name[0]?.toUpperCase()}
                </span>
                <div className="sa-grow">{p.name}</div>
                <span className="sa-num">
                  {CURRENCY_SYMBOL[p.currency] ?? ""}
                  {money(p.amount)}
                </span>
                <Button
                  variant="quiet"
                  aria-label={`Remove ${p.name}`}
                  onClick={() => setPeople(people.filter((_, j) => j !== i))}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="sa-empty">Add the first person.</p>
        )}
        <div className="sa-row">
          <Field label="Name">
            <input
              className="sa-input"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </Field>
          <Field label="Amount">
            <input
              className="sa-input"
              inputMode="decimal"
              value={draft.amount}
              onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
            />
          </Field>
          <Field label="In">
            <select
              className="sa-input"
              value={draft.currency}
              onChange={(e) => setDraft({ ...draft, currency: e.target.value })}
            >
              {["MYR", "SGD", "USD", "IDR", "PHP"].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        </div>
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
        <Button
          variant="ghost"
          disabled={!valid}
          onClick={() => {
            setPeople([...people, { ...draft, name: draft.name.trim() }]);
            setDraft({ ...draft, name: "", address: "" });
          }}
        >
          Add
        </Button>
      </Card>
      <Button
        className="sa-btn-block"
        disabled={!people.length || !address}
        onClick={() => setStage("send")}
      >
        Review {people.length} gift{people.length === 1 ? "" : "s"}
      </Button>
    </>
  );
}

function CardView({ card }: { card: GiftCard }) {
  const { network } = useSera();
  const o = OCCASIONS.find((x) => x.name === card.occasion) ?? OCCASIONS[0];
  return (
    <section
      className="sa-card"
      style={{ background: o.color, color: "#fff", textAlign: "center", padding: "40px 24px" }}
    >
      <p style={{ margin: 0, opacity: 0.85 }}>{card.occasion}</p>
      <h2 style={{ font: '400 34px/1.15 "Instrument Serif", Georgia, serif', margin: "8px 0" }}>
        {card.message}
      </h2>
      <p style={{ margin: 0 }}>Dear {card.to},</p>
      <div className="sa-hero-amount" style={{ margin: "16px 0" }}>
        {CURRENCY_SYMBOL[card.currency] ?? ""}
        {money(card.amount)}
      </div>
      <p style={{ margin: 0 }}>from {card.from}, already in your wallet.</p>
      {card.tx ? (
        <a
          href={`${network.explorer}/tx/${encodeURIComponent(card.tx)}`}
          target="_blank"
          rel="noreferrer"
          style={{ color: "#fff" }}
        >
          View transaction
        </a>
      ) : null}
    </section>
  );
}
