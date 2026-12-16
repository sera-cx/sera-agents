"use client";
// Kutu: a rotating savings group. Everyone puts in the same amount each
// month and the whole pot goes to one member, in order, until everyone has
// collected once. The app never holds the pot: each member pays that round's
// collector directly through Sera, from any stablecoin.
import {
  CURRENCY_SYMBOL,
  type KutuGroup,
  kutuRound,
  money,
  nextPayday,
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
import { isAddress } from "viem";

export default function Page() {
  const { plan, loaded } = useHashPlan("kutu");
  return (
    <AppShell title="Kutu" tagline="Rotating savings with people you trust" repoPath="kutu">
      {!loaded ? null : plan ? <GroupView g={plan} /> : <NewGroup />}
    </AppShell>
  );
}

function NewGroup() {
  const { address, tokens, network } = useSera();
  const now = new Date();
  const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState("MYR");
  const [amount, setAmount] = useState("200");
  const [day, setDay] = useState(5);
  const [start, setStart] = useState(nextMonth.toISOString().slice(0, 7));
  const [members, setMembers] = useState<{ name: string; address: string }[]>([
    { name: "Me", address: address ?? "" },
  ]);
  const receive = tokenForCurrency(tokens, currency);
  const valid =
    name.trim() &&
    receive &&
    Number(amount) > 0 &&
    members.length >= 2 &&
    members.every((m) => m.name.trim() && isAddress(m.address, { strict: false }));

  return (
    <>
      <Card>
        <h2>Start a kutu</h2>
        <Field label="Group name">
          <input
            className="sa-input"
            placeholder="Office kutu 2027"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <div className="sa-row">
          <Field label="Each pays per month">
            <input
              className="sa-input"
              inputMode="decimal"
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
              {["MYR", "SGD", "USD", "IDR", "PHP"].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        </div>
        <div className="sa-row">
          <Field label="First month">
            <input
              className="sa-input"
              type="month"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </Field>
          <Field label="Due on day">
            <select
              className="sa-input"
              value={day}
              onChange={(e) => setDay(Number(e.target.value))}
            >
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </Field>
        </div>
      </Card>
      <Card>
        <h2>Members, in collection order</h2>
        {members.map((m, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
          <div className="sa-row" key={i}>
            <Field label={i === 0 ? "Name" : ""}>
              <input
                className="sa-input"
                aria-label={`Member ${i + 1} name`}
                value={m.name}
                onChange={(e) =>
                  setMembers(members.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                }
              />
            </Field>
            <Field label={i === 0 ? "Wallet" : ""}>
              <input
                className="sa-input"
                aria-label={`Member ${i + 1} wallet`}
                placeholder="0x…"
                spellCheck={false}
                value={m.address}
                onChange={(e) =>
                  setMembers(
                    members.map((x, j) => (j === i ? { ...x, address: e.target.value.trim() } : x)),
                  )
                }
              />
            </Field>
          </div>
        ))}
        <Button variant="quiet" onClick={() => setMembers([...members, { name: "", address: "" }])}>
          + Add member
        </Button>
        <p className="sa-hint">
          Pot each month: {CURRENCY_SYMBOL[currency] ?? ""}
          {money(Number(amount || 0) * members.length)} · {members.length} months
        </p>
      </Card>
      <Button
        className="sa-btn-block"
        disabled={!valid}
        onClick={async () => {
          const g: KutuGroup = {
            kind: "kutu",
            v: 1,
            name: name.trim(),
            currency,
            receive: receive?.symbol as string,
            amount,
            day,
            start,
            members: members.map((m) => ({ name: m.name.trim(), address: m.address })),
            fromBlock: await currentBlock(network),
          };
          window.location.hash = planLink("", g).slice(2);
        }}
      >
        Create group
      </Button>
    </>
  );
}

function GroupView({ g }: { g: KutuGroup }) {
  const { tokens, address } = useSera();
  const round = kutuRound(g);
  const collector = g.members[round];
  const to = tokens.find((t) => t.symbol === g.receive);
  const sym = CURRENCY_SYMBOL[g.currency] ?? "";
  const { items } = useReceipts(g.receive, collector.address, g.fromBlock);
  const enough = to ? items.filter((x) => x.value >= toRaw(g.amount, to)).length : 0;
  const meIdx = g.members.findIndex((m) => m.address.toLowerCase() === address?.toLowerCase());
  const [who, setWho] = useState<number | null>(meIdx >= 0 ? meIdx : null);
  const payer = who !== null ? g.members[who] : null;
  const due = nextPayday(g.day);

  return (
    <>
      <Card>
        <h3>{g.name}</h3>
        <div className="sa-between">
          <div>
            <div className="sa-sub">
              Round {round + 1} of {g.members.length} · due{" "}
              {due.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}
            </div>
            <div className="sa-title" style={{ fontSize: 30 }}>
              {collector.name} collects
            </div>
          </div>
          <span className="sa-num" style={{ fontSize: 20, flex: "none" }}>
            {sym}
            {money(Number(g.amount) * (g.members.length - 1))}
          </span>
        </div>
        <div
          className="sa-bar"
          role="img"
          aria-label={`${enough} of ${g.members.length - 1} payments received`}
        >
          <span style={{ width: `${Math.min(100, (enough / (g.members.length - 1)) * 100)}%` }} />
        </div>
        <p className="sa-sub">
          {enough} of {g.members.length - 1} payments of {sym}
          {money(g.amount)} received by {collector.name}
        </p>
        <ul className="sa-list">
          {g.members.map((m, i) => (
            <li key={m.address + m.name}>
              <span className="sa-avatar" aria-hidden="true">
                {i + 1}
              </span>
              <div className="sa-grow">
                <div>{m.name}</div>
                <div className="sa-sub">{shortAddress(m.address)}</div>
              </div>
              <span className={`sa-tag ${i < round ? "sa-tag-ok" : ""}`}>
                {i < round ? "Collected" : i === round ? "This round" : "Waiting"}
              </span>
              {i !== round ? (
                <Button
                  variant={who === i ? "primary" : "ghost"}
                  className="sa-btn-sm"
                  onClick={() => setWho(i)}
                >
                  {who === i ? "Me" : "That's me"}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>
      {payer && to ? (
        <Card>
          <h2>
            Pay {collector.name} {sym}
            {money(g.amount)}
          </h2>
          <PayPanel
            to={to}
            recipient={collector.address as `0x${string}`}
            amountOut={toRaw(g.amount, to)}
            cta={`Pay ${sym}${money(g.amount)}`}
          />
        </Card>
      ) : who === round ? (
        <Notice>It's your round. Members pay you directly.</Notice>
      ) : null}
      <Card>
        <h3>Invite the group</h3>
        <ShareLink
          url={typeof window === "undefined" ? "" : window.location.href}
          title={g.name}
          qr={false}
        />
      </Card>
      <Notice>
        Kutu only works with people you trust. Sera settles each payment, but nobody can force a
        member to pay.
      </Notice>
    </>
  );
}
