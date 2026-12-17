"use client";
// Kembara: a travel wallet. See what you hold in each currency and convert
// before or during a trip at Sera's rate, into your own wallet.
import {
  balancesOf,
  CURRENCY_SYMBOL,
  fromRaw,
  money,
  type SeraToken,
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
  useSera,
  useStored,
} from "@sera-apps/kit/react";
import { useEffect, useMemo, useState } from "react";

const PLACES: { currency: string; label: string }[] = [
  { currency: "MYR", label: "Malaysia" },
  { currency: "SGD", label: "Singapore" },
  { currency: "USD", label: "US dollar" },
  { currency: "THB", label: "Thailand" },
  { currency: "JPY", label: "Japan" },
  { currency: "IDR", label: "Indonesia" },
  { currency: "PHP", label: "Philippines" },
  { currency: "VND", label: "Vietnam" },
  { currency: "EUR", label: "Europe" },
  { currency: "GBP", label: "United Kingdom" },
  { currency: "AUD", label: "Australia" },
];

export default function Page() {
  const { address, tokens, network, region } = useSera();
  const [balances, setBalances] = useState<Map<string, bigint>>(new Map());
  const [trip, setTrip] = useStored(
    `kembara:trip:${region.id}`,
    region.id === "sg" ? "MYR" : "SGD",
  );
  const [amount, setAmount] = useState("");
  const [refresh, setRefresh] = useState(0);

  const wallet = useMemo(
    () =>
      [...PLACES]
        .sort(
          (a, b) => Number(b.currency === region.currency) - Number(a.currency === region.currency),
        )
        .map((p) => ({ ...p, token: tokenForCurrency(tokens, p.currency) }))
        .filter((p): p is typeof p & { token: SeraToken } => Boolean(p.token)),
    [tokens, region.currency],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh re-reads after a conversion
  useEffect(() => {
    if (!address || !wallet.length) return;
    balancesOf(
      network,
      Array.from(
        new Map(
          [
            ...wallet.map((w) => w.token),
            ...tokens.filter((t) => ["USDT", "USDC"].includes(t.symbol)),
          ].map((t) => [t.symbol, t]),
        ).values(),
      ),
      address,
    )
      .then(setBalances)
      .catch(() => {});
  }, [address, wallet, tokens, network, refresh]);

  const dest = wallet.find((w) => w.currency === trip);
  let out = 0n;
  try {
    out = dest && Number(amount) > 0 ? toRaw(amount, dest.token) : 0n;
  } catch {}
  const held = [...balances.entries()].filter(([, v]) => v > 0n);

  return (
    <AppShell app="travel">
      <Card>
        <h3>Your wallet</h3>
        {held.length === 0 ? (
          <p className="sa-empty">
            {address ? "No stablecoins yet." : "Sign in to see your balances."}
          </p>
        ) : (
          <ul className="sa-list">
            {held.map(([sym, v]) => {
              const t = tokens.find((x) => x.symbol === sym);
              if (!t) return null;
              return (
                <li key={sym}>
                  <span className="sa-avatar" aria-hidden="true">
                    {t.currency.slice(0, 2)}
                  </span>
                  <div className="sa-grow">
                    <div>{t.currency}</div>
                    <div className="sa-sub">{sym}</div>
                  </div>
                  <span className="sa-num">
                    {CURRENCY_SYMBOL[t.currency] ?? ""}
                    {money(fromRaw(v, t))}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <Card>
        <h2>Get travel money</h2>
        <fieldset className="sa-chips">
          <legend className="sa-sr">Destination</legend>
          {wallet.map((w) => (
            <button
              type="button"
              key={w.currency}
              aria-pressed={trip === w.currency}
              onClick={() => setTrip(w.currency)}
            >
              {w.label}
            </button>
          ))}
        </fieldset>
        <Field label={`How much ${trip} do you need?`}>
          <input
            className="sa-input"
            inputMode="decimal"
            placeholder="500"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        {dest && address && out > 0n ? (
          <PayPanel
            key={`${trip}:${amount}`}
            to={dest.token}
            recipient={address}
            amountOut={out}
            allowSameToken={false}
            cta={`Get ${CURRENCY_SYMBOL[trip] ?? ""}${money(amount)}`}
            onPaid={() => setTimeout(() => setRefresh((n) => n + 1), 8000)}
          />
        ) : !address ? (
          <Notice>Sign in to convert into your wallet.</Notice>
        ) : null}
        <Button variant="quiet" onClick={() => setRefresh((n) => n + 1)}>
          Refresh balances
        </Button>
      </Card>
      <Notice>
        Spending abroad needs a merchant or card that accepts stablecoins. Cash-out needs a local
        partner.
      </Notice>
    </AppShell>
  );
}
