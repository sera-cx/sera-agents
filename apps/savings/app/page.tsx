"use client";
// Tabung: savings goals in the currency you'll spend in. Top up by converting
// from any stablecoin into the goal's currency, into your own wallet. The
// money never leaves your wallet; the app only keeps track of what you set
// aside for each goal.
import {
  balancesOf,
  CURRENCY_SYMBOL,
  fromRaw,
  money,
  type SavingsGoal,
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
  useHashPlan,
  useSera,
  useStored,
} from "@sera-apps/kit/react";
import { useEffect, useState } from "react";

interface Goal extends SavingsGoal {
  id: string;
  saved: string;
}

export default function Page() {
  const { address, tokens, network } = useSera();
  const { plan } = useHashPlan("goal");
  const [goals, setGoals] = useStored<Goal[]>("tabung:v1", []);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [balances, setBalances] = useState<Map<string, bigint>>(new Map());

  // biome-ignore lint/correctness/useExhaustiveDependencies: add the shared goal once
  useEffect(() => {
    if (!plan) return;
    const g: Goal = { ...plan, id: crypto.randomUUID(), saved: "0" };
    setGoals([...goals, g]);
    setOpen(g.id);
    window.history.replaceState(null, "", window.location.pathname);
  }, [plan]);

  useEffect(() => {
    if (!address || !tokens.length) return;
    const syms = new Set(goals.map((g) => tokenForCurrency(tokens, g.currency)?.symbol));
    const list = tokens.filter((t) => syms.has(t.symbol));
    if (list.length)
      balancesOf(network, list, address)
        .then(setBalances)
        .catch(() => {});
  }, [address, tokens, goals, network]);

  return (
    <AppShell title="Tabung" tagline="Save for what matters, in its currency" repoPath="savings">
      {goals.map((g) => {
        const tok = tokenForCurrency(tokens, g.currency);
        const pct = Math.min(100, (Number(g.saved) / Number(g.target)) * 100);
        const sym = CURRENCY_SYMBOL[g.currency] ?? "";
        const bal = tok ? balances.get(tok.symbol) : undefined;
        return (
          <Card key={g.id}>
            <div className="sa-between">
              <div>
                <h2>{g.name}</h2>
                <p className="sa-sub">
                  {sym}
                  {money(g.saved)} of {sym}
                  {money(g.target)}
                  {g.by ? ` · by ${g.by}` : ""}
                </p>
              </div>
              <span className="sa-num">{Math.round(pct)}%</span>
            </div>
            <div className="sa-bar" role="img" aria-label={`${Math.round(pct)}% saved`}>
              <span style={{ width: `${pct}%` }} />
            </div>
            {open === g.id && tok ? (
              <TopUp
                goal={g}
                onSaved={(amt) =>
                  setGoals(
                    goals.map((x) =>
                      x.id === g.id
                        ? { ...x, saved: (Number(x.saved) + Number(amt)).toFixed(2) }
                        : x,
                    ),
                  )
                }
              />
            ) : (
              <div className="sa-row">
                <Button variant="ghost" onClick={() => setOpen(g.id)} disabled={!tok}>
                  Top up
                </Button>
                <Button
                  variant="quiet"
                  onClick={() => setGoals(goals.filter((x) => x.id !== g.id))}
                >
                  Remove
                </Button>
              </div>
            )}
            {bal !== undefined && tok ? (
              <p className="sa-hint">
                Your wallet holds {money(fromRaw(bal, tok))} {tok.symbol}
              </p>
            ) : null}
            {!tok ? (
              <Notice tone="error">Sera has no {g.currency} stablecoin on this network yet.</Notice>
            ) : null}
          </Card>
        );
      })}
      {adding || goals.length === 0 ? (
        <NewGoal
          onAdd={(g) => {
            setGoals([...goals, g]);
            setAdding(false);
          }}
        />
      ) : (
        <Button variant="ghost" className="sa-btn-block" onClick={() => setAdding(true)}>
          New goal
        </Button>
      )}
      <Notice>
        Your savings stay in your own wallet. Tabung only tracks how much you've set aside for each
        goal.
      </Notice>
    </AppShell>
  );
}

function TopUp({ goal, onSaved }: { goal: Goal; onSaved: (amount: string) => void }) {
  const { tokens, address } = useSera();
  const [amount, setAmount] = useState("");
  const to = tokenForCurrency(tokens, goal.currency);
  let out = 0n;
  try {
    out = to && Number(amount) > 0 ? toRaw(amount, to) : 0n;
  } catch {}
  const sym = CURRENCY_SYMBOL[goal.currency] ?? "";
  return (
    <div className="sa-pay">
      <Field label={`Add to ${goal.name}`}>
        <input
          className="sa-input"
          inputMode="decimal"
          placeholder="100"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </Field>
      {to && address && out > 0n ? (
        <PayPanel
          key={amount}
          to={to}
          recipient={address}
          amountOut={out}
          allowSameToken={false}
          payWith={["USDT", "USDC", "MYRT", "XSGD"]}
          cta={`Save ${sym}${money(amount)}`}
          onPaid={() => onSaved(amount)}
        />
      ) : null}
      {to && Number(amount) > 0 ? (
        <Button variant="quiet" onClick={() => onSaved(amount)}>
          I already hold {to.symbol}: just set it aside
        </Button>
      ) : null}
    </div>
  );
}

function NewGoal({ onAdd }: { onAdd: (g: Goal) => void }) {
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState("MYR");
  const [target, setTarget] = useState("");
  const [by, setBy] = useState("");
  return (
    <Card>
      <h2>New goal</h2>
      <Field label="Saving for">
        <input
          className="sa-input"
          placeholder="Raya balik kampung"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <div className="sa-row">
        <Field label="Target">
          <input
            className="sa-input"
            inputMode="decimal"
            placeholder="1500"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          />
        </Field>
        <Field label="Currency">
          <select
            className="sa-input"
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
          >
            {["MYR", "SGD", "USD", "JPY", "THB", "IDR", "EUR"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="By (optional)">
        <input
          className="sa-input"
          type="date"
          value={by}
          onChange={(e) => setBy(e.target.value)}
        />
      </Field>
      <Button
        className="sa-btn-block"
        disabled={!name.trim() || !(Number(target) > 0)}
        onClick={() =>
          onAdd({
            kind: "goal",
            v: 1,
            id: crypto.randomUUID(),
            name: name.trim(),
            currency,
            target,
            by: by || undefined,
            saved: "0",
          })
        }
      >
        Create goal
      </Button>
    </Card>
  );
}
