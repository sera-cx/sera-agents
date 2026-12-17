import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeState } from "./link";
import { invoiceTotal, nextPayday, planLink, splitEqually } from "./plans";

test("equal split adds up to the total", () => {
  const s = splitEqually("100", 3);
  assert.deepEqual(s, ["33.34", "33.33", "33.33"]);
  assert.equal(s.reduce((a, b) => a + Number(b), 0).toFixed(2), "100.00");
});

test("payday clamps to short months and rolls over", () => {
  assert.equal(nextPayday(31, new Date("2027-02-10")).toISOString().slice(0, 10), "2027-02-28");
  assert.equal(nextPayday(25, new Date("2026-12-26")).toISOString().slice(0, 10), "2027-01-25");
  assert.equal(nextPayday(25, new Date("2026-12-25")).toISOString().slice(0, 10), "2026-12-25");
});

test("plan links round-trip", () => {
  const plan = {
    kind: "invoice" as const,
    v: 1 as const,
    number: "INV-1",
    from: "Aisyah Studio",
    to: "Kopi Co",
    currency: "MYR",
    receive: "MYRT",
    payTo: "0x0000000000000000000000000000000000000001",
    items: [{ description: "Logo", quantity: 2, price: "450" }],
  };
  const link = planLink("https://invoices.example/", plan);
  assert.ok(link.startsWith("https://invoices.example/#"));
  assert.deepEqual(decodeState(link.split("#")[1]), plan);
  assert.equal(invoiceTotal(plan), 900);
});

test("kutu rounds follow the start month and stop at the last member", async () => {
  const { kutuRound } = await import("./plans");
  const g = { start: "2027-01", members: [{}, {}, {}] as never };
  assert.equal(kutuRound(g, new Date("2026-12-20")), 0);
  assert.equal(kutuRound(g, new Date("2027-02-03")), 1);
  assert.equal(kutuRound(g, new Date("2028-01-01")), 2);
});
