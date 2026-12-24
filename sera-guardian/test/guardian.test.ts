import { describe, expect, it } from "vitest";
import {
  type Allowance,
  AllowanceLedger,
  DAY_MS,
  evaluate,
  type GuardianLimits,
  monthStart,
  validateAllowance,
} from "../src/guardian.js";

const WALLET = "0x1111111111111111111111111111111111111111";
const MUM = "0x2222222222222222222222222222222222222222";
const NEW_PAYEE = "0x3333333333333333333333333333333333333333";
const STRANGER = "0x4444444444444444444444444444444444444444";
const USDC = "0x5555555555555555555555555555555555555555";
const OTHER_TOKEN = "0x6666666666666666666666666666666666666666";

// 2027-01-15 12:00 Malaysia time
const NOW = Date.UTC(2027, 0, 15, 4, 0, 0);
const RM = (n: number) => BigInt(n * 100); // sen

const limits: GuardianLimits = {
  strongConfirmAbove: RM(5000),
  maxMainWalletMonthlyBudget: RM(2000),
};

function allowance(over: Partial<Allowance> = {}): Allowance {
  return {
    id: "a1",
    wallet: WALLET,
    monthlyBudget: RM(2000),
    perPaymentCap: RM(500),
    tokens: [USDC],
    recipients: [
      { address: MUM, label: "Mum", addedAt: NOW - 30 * DAY_MS },
      { address: NEW_PAYEE, label: "Landlord", addedAt: NOW - 60 * 60 * 1000 },
    ],
    createdAt: NOW - DAY_MS,
    expiresAt: NOW + 60 * DAY_MS,
    ...over,
  };
}

const pay = (over: Record<string, unknown> = {}) =>
  ({
    kind: "payment",
    wallet: WALLET,
    token: USDC,
    recipient: MUM,
    amount: RM(300),
    ...over,
  }) as const;

describe("evaluate", () => {
  it("lets reads through at tier 0", () => {
    expect(
      evaluate({ kind: "read" }, { ledger: new AllowanceLedger(), limits, now: NOW }),
    ).toMatchObject({
      tier: 0,
      action: "auto",
    });
  });

  it("runs a payment inside the allowance at tier 1 with a 10 minute cancel window", () => {
    const d = evaluate(pay(), {
      allowance: allowance(),
      ledger: new AllowanceLedger(),
      limits,
      now: NOW,
    });
    expect(d).toMatchObject({ tier: 1, action: "auto" });
    expect(d.cancellableUntil).toBe(NOW + 10 * 60 * 1000);
  });

  it("matches addresses regardless of case", () => {
    const d = evaluate(
      pay({
        recipient: MUM.toUpperCase().replace("0X", "0x"),
        token: USDC.toUpperCase().replace("0X", "0x"),
      }),
      {
        allowance: allowance(),
        ledger: new AllowanceLedger(),
        limits,
        now: NOW,
      },
    );
    expect(d.tier).toBe(1);
  });

  it.each([
    ["no allowance", undefined, pay(), "no allowance"],
    ["recipient not saved", allowance(), pay({ recipient: STRANGER }), "this person is not on your automatic payments list"],
    [
      "recipient in cool-off",
      allowance(),
      pay({ recipient: NEW_PAYEE }),
      "recipient was saved less than 24 hours ago",
    ],
    [
      "over the per-payment cap",
      allowance(),
      pay({ amount: RM(501) }),
      "amount is above the per-payment cap",
    ],
    ["token not allowed", allowance(), pay({ token: OTHER_TOKEN }), "token not in the allowance"],
    ["other wallet", allowance(), pay({ wallet: STRANGER }), "payment is from a different wallet"],
    ["expired", allowance({ expiresAt: NOW }), pay(), "allowance expired"],
    ["revoked", allowance({ revoked: true }), pay(), "allowance revoked"],
  ])("asks for a tap when %s", (_name, a, req, reason) => {
    const d = evaluate(req, { allowance: a, ledger: new AllowanceLedger(), limits, now: NOW });
    expect(d.tier).toBe(2);
    expect(d.action).toBe("confirm");
    expect(d.reasons).toContain(reason);
  });

  it("asks for a tap once the monthly budget would be exceeded", () => {
    const a = allowance();
    const ledger = new AllowanceLedger();
    for (let i = 0; i < 4; i++) {
      ledger.queue({
        id: `p${i}`,
        allowanceId: a.id,
        amount: RM(450),
        recipient: MUM,
        token: USDC,
        createdAt: NOW - DAY_MS,
        releaseAt: NOW,
      });
    }
    expect(
      evaluate(pay({ amount: RM(200) }), { allowance: a, ledger, limits, now: NOW }).tier,
    ).toBe(1);
    const d = evaluate(pay({ amount: RM(201) }), { allowance: a, ledger, limits, now: NOW });
    expect(d.tier).toBe(2);
    expect(d.reasons).toContain("would exceed this month's budget");
  });

  it("needs strong confirmation at or above the threshold", () => {
    const d = evaluate(pay({ amount: RM(5000) }), {
      allowance: allowance(),
      ledger: new AllowanceLedger(),
      limits,
      now: NOW,
    });
    expect(d).toMatchObject({ tier: 3, action: "strong_confirm" });
  });

  it.each(["allowance", "recipients", "signer", "policy"] as const)(
    "treats a %s change as tier 3",
    (change) => {
      expect(
        evaluate({ kind: "admin", change }, { ledger: new AllowanceLedger(), limits, now: NOW }),
      ).toMatchObject({
        tier: 3,
        action: "strong_confirm",
      });
    },
  );

  it("refuses a flagged recipient even inside the allowance", () => {
    const d = evaluate(pay({ recipientFlagged: true }), {
      allowance: allowance(),
      ledger: new AllowanceLedger(),
      limits,
      now: NOW,
    });
    expect(d.action).toBe("deny");
  });

  it("refuses a zero amount", () => {
    expect(
      evaluate(pay({ amount: 0n }), {
        allowance: allowance(),
        ledger: new AllowanceLedger(),
        limits,
        now: NOW,
      }).action,
    ).toBe("deny");
  });
});

describe("AllowanceLedger", () => {
  const a = allowance();
  const entry = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    allowanceId: a.id,
    amount: RM(100),
    recipient: MUM,
    token: USDC,
    createdAt: NOW,
    releaseAt: NOW + 10 * 60 * 1000,
    ...over,
  });

  it("cancels only inside the window", () => {
    const l = new AllowanceLedger();
    l.queue(entry("x"));
    l.queue(entry("y"));
    expect(l.cancel("x", NOW + 9 * 60 * 1000)).toBe(true);
    expect(l.cancel("y", NOW + 10 * 60 * 1000)).toBe(false);
    expect(l.cancel("x", NOW)).toBe(false);
    expect(l.cancel("nope", NOW)).toBe(false);
  });

  it("releases only after the window, oldest first, and never cancelled ones", () => {
    const l = new AllowanceLedger();
    l.queue(entry("late", { releaseAt: NOW + 20 }));
    l.queue(entry("early", { releaseAt: NOW + 10 }));
    l.queue(entry("cancelled", { releaseAt: NOW + 30 }));
    l.cancel("cancelled", NOW);
    expect(l.due(NOW + 5)).toEqual([]);
    expect(l.due(NOW + 100).map((e) => e.id)).toEqual(["early", "late"]);
  });

  it("refuses a reused payment id so a retry cannot pay twice", () => {
    const l = new AllowanceLedger();
    l.queue(entry("x"));
    expect(() => l.queue(entry("x"))).toThrow(/already recorded/);
  });

  it("gives back budget for cancelled and failed payments", () => {
    const l = new AllowanceLedger();
    l.queue(entry("ok"));
    l.queue(entry("cancel"));
    l.queue(entry("fail"));
    l.cancel("cancel", NOW);
    l.markFailed("fail");
    l.markReleased("ok");
    expect(l.committedThisMonth(a, NOW)).toBe(RM(100));
    expect(() => l.markReleased("ok")).toThrow(/is released/);
  });

  it("counts a payment being sent and can still fail it", () => {
    const l = new AllowanceLedger();
    l.queue(entry("s"));
    l.markSending("s");
    expect(l.committedThisMonth(a, NOW)).toBe(RM(100));
    expect(l.cancel("s", NOW)).toBe(false);
    expect(() => l.markSending("s")).toThrow();
    l.markFailed("s");
    expect(l.committedThisMonth(a, NOW)).toBe(0n);
  });

  it("starts a new budget each calendar month in Malaysia time", () => {
    const l = new AllowanceLedger();
    // 31 Jan 2027 23:30 MYT = 31 Jan 15:30 UTC
    const lastDay = Date.UTC(2027, 0, 31, 15, 30);
    // 1 Feb 2027 00:30 MYT = 31 Jan 16:30 UTC
    const firstDay = Date.UTC(2027, 0, 31, 16, 30);
    l.queue(entry("jan", { createdAt: lastDay }));
    expect(l.committedThisMonth(a, lastDay)).toBe(RM(100));
    expect(l.committedThisMonth(a, firstDay)).toBe(0n);
  });
});

describe("monthStart", () => {
  it("uses the time zone offset", () => {
    expect(monthStart(Date.UTC(2027, 1, 10), 480)).toBe(Date.UTC(2027, 0, 31, 16, 0));
    expect(monthStart(Date.UTC(2027, 1, 10), 0)).toBe(Date.UTC(2027, 1, 1));
  });
});

describe("validateAllowance", () => {
  it("accepts a sensible allowance", () => {
    expect(validateAllowance(allowance(), limits)).toEqual([]);
  });

  it("rejects allowances over 90 days, oversized caps and empty lists", () => {
    const problems = validateAllowance(
      allowance({
        expiresAt: NOW + 120 * DAY_MS,
        perPaymentCap: RM(5000),
        monthlyBudget: RM(3000),
        tokens: [],
        recipients: [],
      }),
      limits,
    );
    expect(problems).toEqual(
      expect.arrayContaining([
        "allowance may last at most 90 days",
        "per-payment cap must be below the strong-confirmation threshold",
        "budget above the main-wallet limit: use a separate spending wallet",
        "at least one token is required",
        "at least one saved recipient is required",
      ]),
    );
  });
});
