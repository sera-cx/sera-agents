/**
 * The "Kuih lapis" motif: a small layered slice. Task icons are 3-stripe
 * slices coloured by the kind of task; the money card is a slice with one
 * layer per currency.
 */

export type TaskKind = "bill" | "family" | "money" | "shop" | "subscription" | "pay";

const KIND_COLOUR: Record<TaskKind, string> = {
  bill: "var(--yolk)",
  family: "var(--pink)",
  money: "var(--sera)",
  shop: "var(--caramel)",
  subscription: "var(--lilac)",
  pay: "var(--gula)",
};

/** Guesses a task's kind from its words, for its icon colour. */
export function kindOf(text: string): TaskKind {
  const t = text.toLowerCase();
  if (/\b(bill|electric|water|phone|internet|tnb|astro|unifi)\b/.test(t)) return "bill";
  if (/\b(mum|mom|mother|dad|father|family|home|pulang|parents?|sister|brother|kids?)\b/.test(t))
    return "family";
  if (/\b(subscri|monthly|every month|weekly|recurring|gym|netflix|spotify)/.test(t))
    return "subscription";
  if (/\b(buy|shop|order|kedai|store|purchase)\b/.test(t)) return "shop";
  if (/\b(gaji|payroll|salary|team|invoice|invois|kongsi|split)\b/.test(t)) return "pay";
  return "money";
}

export function KuihIcon({ kind, size = 22 }: { kind: TaskKind; size?: number }) {
  const c = KIND_COLOUR[kind];
  return (
    <span className="kuih" style={{ width: size, height: size }} aria-hidden="true">
      <span style={{ background: c }} />
      <span className="kuih-cream" />
      <span style={{ background: c }} />
    </span>
  );
}

const LAYER = [
  "var(--sera)",
  "var(--pink)",
  "var(--yolk)",
  "var(--caramel)",
  "var(--lilac)",
  "var(--gula)",
];

/** A slice with one layer per currency, and a legend with each amount. */
export function MoneySlice({ layers }: { layers: { label: string; amount: string }[] }) {
  if (layers.length === 0) return null;
  return (
    <div className="slice-wrap">
      <div className="slice" aria-hidden="true">
        {layers.map((l, i) => (
          <span key={l.label} style={{ background: LAYER[i % LAYER.length] }} />
        ))}
      </div>
      <ul className="slice-legend">
        {layers.map((l, i) => (
          <li key={l.label}>
            <span
              className="dot"
              style={{ background: LAYER[i % LAYER.length] }}
              aria-hidden="true"
            />
            <span className="slice-label">{l.label}</span>
            <span className="slice-amount">{l.amount}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
