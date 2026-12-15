import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeState } from "@sera-apps/kit";
import { z } from "zod";
import { TOOLS } from "./tools";

const call = (name: string, args: unknown) => {
  const t = TOOLS.find((x) => x.name === name);
  if (!t) throw new Error(name);
  return t.run(z.object(t.shape).parse(args) as never) as Record<string, unknown>;
};
const plan = (link: unknown) => decodeState<Record<string, unknown>>(String(link).split("#")[1]);
const A = "0x1111111111111111111111111111111111111111";

test("payroll plan link opens Gaji with the team", () => {
  const out = call("gaji_create_payroll_plan", {
    payday: 25,
    people: [
      { name: "Aina", address: A, currency: "MYR", amount: "3500" },
      { name: "Budi", address: A, currency: "IDR", amount: "9000000" },
    ],
  });
  assert.match(String(out.link), /^https:\/\/gaji\.sera\.cx\/#/);
  const p = plan(out.link);
  assert.equal(p?.kind, "payroll");
  assert.equal(p?.payWith, "USDC");
  assert.equal((p?.people as unknown[] | undefined)?.length, 2);
});

test("split bill splits the total equally", () => {
  const out = call("kongsi_create_split_bill", {
    title: "Dinner",
    currency: "MYR",
    pay_to: A,
    total: "100",
    people: [{ name: "Me" }, { name: "Ali" }, { name: "Mei" }],
  });
  assert.deepEqual(
    ((plan(out.link)?.people ?? []) as { share: string }[]).map((p) => p.share),
    ["33.34", "33.33", "33.33"],
  );
});

test("bad addresses are refused", () => {
  assert.throws(() =>
    call("pulang_prepare_send", { name: "Mak", address: "0x123", currency: "PHP" }),
  );
});

test("invoice total", () => {
  const out = call("invois_create_invoice", {
    from: "Studio",
    to: "Kopi Co",
    currency: "MYR",
    pay_to: A,
    items: [{ description: "Logo", quantity: 2, price: "450" }],
  });
  assert.equal(out.total, "900.00");
  assert.equal(plan(out.link)?.receive, "MYRT");
});
