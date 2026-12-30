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
  assert.match(String(out.link), /^https:\/\/agents\.sera\.cx\/store\/payroll\/#/);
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
  const out = call("invoice_create", {
    from: "Studio",
    to: "Kopi Co",
    currency: "MYR",
    pay_to: A,
    items: [{ description: "Logo", quantity: 2, price: "450" }],
  });
  assert.equal(out.total, "900.00");
  assert.equal(plan(out.link)?.receive, "MYRT");
});

test("every new tool returns a link of the right kind", () => {
  const cases: [string, unknown, string][] = [
    ["minta_create_request", { name: "Aina", pay_to: A, currency: "MYR", amount: "50" }, "request"],
    [
      "bayar_pukal_prepare",
      { rows: [{ name: "Ali", address: A, currency: "MYR", amount: "10" }] },
      "bulk",
    ],
    [
      "duit_raya_prepare",
      {
        occasion: "Hari Raya",
        from: "Pak Long",
        people: [{ name: "Adik", address: A, currency: "MYR", amount: "50" }],
      },
      "gift",
    ],
    [
      "kutu_create_group",
      {
        name: "Office",
        currency: "MYR",
        amount: "200",
        day: 5,
        start: "2027-01",
        members: [
          { name: "A", address: A },
          { name: "B", address: A },
        ],
      },
      "kutu",
    ],
    ["tabung_create_goal", { name: "Raya", currency: "MYR", target: "1500" }, "goal"],
    ["derma_create_page", { name: "Surau", pay_to: A, currency: "MYR" }, "donate"],
    [
      "yuran_create_fee_link",
      { institution: "School", pay_to: A, currency: "SGD", amount: "1200", reference: "T1" },
      "fee",
    ],
  ];
  for (const [name, args, kind] of cases)
    assert.equal(plan(call(name, args).link)?.kind, kind, name);
});

test("Singapore edition lists Chinese names", () => {
  const apps = call("list_sera_apps", { region: "sg" }) as unknown as {
    id: string;
    name: string;
    url: string;
  }[];
  const gift = apps.find((a) => a.id === "duit-raya");
  assert.equal(gift?.name, "红包");
  assert.match(String(gift?.url), /\?region=sg$/);
  const my = call("list_sera_apps", {}) as unknown as { id: string; name: string }[];
  assert.equal(my.find((a) => a.id === "gaji")?.name, "Gaji");
});
