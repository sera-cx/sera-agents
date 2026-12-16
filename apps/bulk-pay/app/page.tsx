"use client";
// Bayar Pukal: pay many suppliers, freelancers or sellers at once. Paste a
// CSV or add rows; each person is paid in their own currency from one
// stablecoin, with one signature per payment. Download a CSV of what was paid.
import {
  AppShell,
  BatchPay,
  type BatchRow,
  Button,
  Card,
  Field,
  Notice,
  useHashPlan,
} from "@sera-apps/kit/react";
import { useEffect, useMemo, useState } from "react";
import { parseCsv } from "./csv";

const SAMPLE = `name,address,currency,amount,reference
Kedai Runcit Ali,0x3f5e7d9c1b3a5f7e9d1c3b5a7f9e1d3c5b7a9f1e,MYR,1250.00,PO-1042
Lim Packaging,0x9c1d3e5f7a9b1c3d5e7f9a1b3c5d7e9f1a3b5c7d,MYR,830.40,INV-889`;

export default function Page() {
  const { plan } = useHashPlan("bulk");
  const [csv, setCsv] = useState("");
  const [title, setTitle] = useState("Supplier payments");
  const [payWith, setPayWith] = useState("USDT");
  const [stage, setStage] = useState<"edit" | "pay">("edit");
  const [paid, setPaid] = useState<{ row: BatchRow; tradeId?: string; at: string }[]>([]);

  useEffect(() => {
    if (!plan) return;
    setTitle(plan.title);
    setPayWith(plan.payWith);
    setCsv(
      [
        "name,address,currency,amount,reference",
        ...plan.rows.map((r) =>
          [r.name, r.address, r.currency, r.amount, r.reference ?? ""].join(","),
        ),
      ].join("\n"),
    );
    window.history.replaceState(null, "", window.location.pathname);
  }, [plan]);

  const { rows, errors } = useMemo(() => parseCsv(csv), [csv]);
  const batch: BatchRow[] = useMemo(
    () =>
      rows.map((r) => ({
        name: r.name,
        address: r.address,
        currency: r.currency,
        amount: r.amount,
        detail: r.reference,
      })),
    [rows],
  );

  return (
    <AppShell title="Bayar Pukal" tagline="Pay many people in one run" repoPath="bulk-pay">
      {stage === "edit" ? (
        <Card>
          <Field label="Run name">
            <input className="sa-input" value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field
            label="Payments"
            hint="One per line: name, wallet, currency, amount, reference (optional)"
          >
            <textarea
              className="sa-input"
              rows={8}
              spellCheck={false}
              placeholder={SAMPLE}
              value={csv}
              onChange={(e) => setCsv(e.target.value)}
              style={{ fontFamily: "ui-monospace, monospace", fontSize: 13 }}
            />
          </Field>
          <div className="sa-row">
            <Button variant="ghost" onClick={() => setCsv(SAMPLE)}>
              Use sample
            </Button>
            <Field label="Pay from">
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
          {errors.length ? <Notice tone="error">{errors.slice(0, 3).join(". ")}</Notice> : null}
          <Button className="sa-btn-block" disabled={!rows.length} onClick={() => setStage("pay")}>
            Review {rows.length || ""} payment{rows.length === 1 ? "" : "s"}
          </Button>
        </Card>
      ) : (
        <>
          <Card>
            <div className="sa-between">
              <h2>{title}</h2>
              <Button variant="quiet" onClick={() => setStage("edit")}>
                Edit
              </Button>
            </div>
            <BatchPay
              rows={batch}
              payWith={payWith}
              onRowPaid={(row, r) =>
                setPaid((p) => [
                  ...p,
                  { row, tradeId: r.tradeId ?? r.txHash, at: new Date().toISOString() },
                ])
              }
            />
          </Card>
          {paid.length ? (
            <Button
              variant="ghost"
              className="sa-btn-block"
              onClick={() => downloadCsv(title, paid)}
            >
              Download payment record (CSV)
            </Button>
          ) : null}
        </>
      )}
    </AppShell>
  );
}

function downloadCsv(title: string, paid: { row: BatchRow; tradeId?: string; at: string }[]) {
  const lines = [
    "name,address,currency,amount,reference,sera_trade_or_tx,paid_at",
    ...paid.map((p) =>
      [
        p.row.name,
        p.row.address,
        p.row.currency,
        p.row.amount,
        p.row.detail ?? "",
        p.tradeId ?? "",
        p.at,
      ].join(","),
    ),
  ];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
  a.download = `${title.replace(/\W+/g, "-").toLowerCase()}-paid.csv`;
  a.click();
}
