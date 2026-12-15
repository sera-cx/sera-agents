"use client";
// Pulang: send money home. Save the people you send to, type what they
// should receive in their currency, and pay from any stablecoin you hold.
// Sera converts and delivers to their wallet in one signed Intent.
import {
  CURRENCY_SYMBOL,
  money,
  readHashState,
  type SendHomeDraft,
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
import { isAddress } from "viem";

interface Recipient {
  name: string;
  address: string;
  currency: string;
  receive?: string;
}

interface Sent {
  to: string;
  amount: string;
  currency: string;
  at: number;
  tradeId?: string;
}

const COUNTRIES: { currency: string; label: string }[] = [
  { currency: "MYR", label: "Malaysia" },
  { currency: "IDR", label: "Indonesia" },
  { currency: "PHP", label: "Philippines" },
  { currency: "INR", label: "India" },
  { currency: "THB", label: "Thailand" },
  { currency: "VND", label: "Vietnam" },
  { currency: "SGD", label: "Singapore" },
  { currency: "USD", label: "United States" },
  { currency: "EUR", label: "Euro area" },
];

const STORE = "pulang:v1";

function load(): { recipients: Recipient[]; history: Sent[] } {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "") ?? { recipients: [], history: [] };
  } catch {
    return { recipients: [], history: [] };
  }
}

export default function Page() {
  const { tokens } = useSera();
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [history, setHistory] = useState<Sent[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [amount, setAmount] = useState("");
  const [payWith, setPayWith] = useState<string | undefined>();

  useEffect(() => {
    const s = load();
    // A draft from the Sera assistant (or a shared link) adds or selects a recipient.
    const draft = readHashState<SendHomeDraft>();
    if (draft?.kind === "send-home" && isAddress(draft.recipient.address)) {
      const i = s.recipients.findIndex(
        (r) => r.address.toLowerCase() === draft.recipient.address.toLowerCase(),
      );
      if (i < 0) s.recipients.push(draft.recipient);
      setSelected(i < 0 ? s.recipients.length - 1 : i);
      if (draft.amount) setAmount(draft.amount);
      if (draft.payWith) setPayWith(draft.payWith);
      window.history.replaceState(null, "", window.location.pathname);
    }
    setRecipients(s.recipients);
    setHistory(s.history);
  }, []);

  const save = (r: Recipient[], h: Sent[]) => {
    setRecipients(r);
    setHistory(h);
    localStorage.setItem(STORE, JSON.stringify({ recipients: r, history: h }));
  };

  const person = selected !== null ? recipients[selected] : null;
  const to = person
    ? person.receive
      ? tokens.find((t) => t.symbol === person.receive)
      : tokenForCurrency(tokens, person.currency)
    : undefined;
  const sym = person ? (CURRENCY_SYMBOL[person.currency] ?? "") : "";
  let amountOut = 0n;
  try {
    amountOut = to && Number(amount) > 0 ? toRaw(amount, to) : 0n;
  } catch {
    amountOut = 0n;
  }

  return (
    <AppShell title="Pulang" tagline="Send money home, in their currency" repoPath="send-home">
      <Card>
        <div className="sa-between">
          <h2>Send to</h2>
          <Button variant="quiet" onClick={() => setAdding(true)}>
            + New
          </Button>
        </div>
        {recipients.length === 0 && !adding ? (
          <p className="sa-empty">Add the first person you send money to.</p>
        ) : (
          <ul className="sa-list">
            {recipients.map((r, i) => (
              <li key={r.address}>
                <span className="sa-avatar" aria-hidden="true">
                  {r.name[0]?.toUpperCase()}
                </span>
                <div className="sa-grow">
                  <div>{r.name}</div>
                  <div className="sa-sub">
                    {COUNTRIES.find((c) => c.currency === r.currency)?.label ?? r.currency} ·{" "}
                    {shortAddress(r.address)}
                  </div>
                </div>
                <Button
                  variant={selected === i ? "primary" : "ghost"}
                  className="sa-btn-sm"
                  aria-pressed={selected === i}
                  onClick={() => setSelected(i)}
                >
                  {selected === i ? "Selected" : "Send"}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {adding ? (
          <AddRecipient
            onCancel={() => setAdding(false)}
            onAdd={(r) => {
              const next = [...recipients, r];
              save(next, history);
              setSelected(next.length - 1);
              setAdding(false);
            }}
          />
        ) : null}
      </Card>

      {person ? (
        <Card>
          <Field label={`${person.name} gets`}>
            <div className="sa-row" style={{ alignItems: "baseline" }}>
              <span className="sa-amount" style={{ flex: "none" }}>
                {sym}
              </span>
              <input
                className="sa-input sa-amount"
                inputMode="decimal"
                placeholder="0"
                aria-label="Amount they receive"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <span className="sa-tag">{to?.symbol ?? person.currency}</span>
            </div>
          </Field>
          {!to ? (
            <Notice tone="error">
              Sera has no {person.currency} stablecoin on this network yet.
            </Notice>
          ) : amountOut > 0n ? (
            <PayPanel
              key={`${person.address}:${amount}`}
              to={to}
              recipient={person.address as `0x${string}`}
              amountOut={amountOut}
              payWith={["USDC", "USDT", "MYRT", "XSGD"]}
              defaultPayWith={payWith}
              cta={`Send ${sym}${money(amount)}`}
              onPaid={(r) =>
                save(
                  recipients,
                  [
                    {
                      to: person.name,
                      amount,
                      currency: person.currency,
                      at: Date.now(),
                      tradeId: r.tradeId,
                    },
                    ...history,
                  ].slice(0, 50),
                )
              }
            />
          ) : null}
        </Card>
      ) : null}

      {history.length ? (
        <Card>
          <h3>Recent</h3>
          <ul className="sa-list">
            {history.slice(0, 8).map((h) => (
              <li key={h.at}>
                <div className="sa-grow">
                  <div>{h.to}</div>
                  <div className="sa-sub">{new Date(h.at).toLocaleDateString()}</div>
                </div>
                <span className="sa-num">
                  {CURRENCY_SYMBOL[h.currency] ?? ""}
                  {money(h.amount)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Notice>
        Pulang pays to a wallet. Cash-out to a bank account needs a licensed off-ramp partner in the
        receiving country.
      </Notice>
    </AppShell>
  );
}

function AddRecipient({
  onAdd,
  onCancel,
}: {
  onAdd: (r: Recipient) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [currency, setCurrency] = useState("PHP");
  const valid = name.trim() && isAddress(address);
  return (
    <div className="sa-pay">
      <Field label="Name">
        <input
          className="sa-input"
          placeholder="Mak"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="Their wallet address" hint="An Ethereum address, 0x…">
        <input
          className="sa-input"
          placeholder="0x…"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          value={address}
          onChange={(e) => setAddress(e.target.value.trim())}
        />
      </Field>
      <Field label="Country">
        <select className="sa-input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
          {COUNTRIES.map((c) => (
            <option key={c.currency} value={c.currency}>
              {c.label} ({c.currency})
            </option>
          ))}
        </select>
      </Field>
      <div className="sa-row">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button disabled={!valid} onClick={() => onAdd({ name: name.trim(), address, currency })}>
          Save
        </Button>
      </div>
    </div>
  );
}
