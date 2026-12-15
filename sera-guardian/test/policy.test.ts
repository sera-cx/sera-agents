import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { INTENT_FIELDS } from "../src/intent.js";
import { buildSeraAllowancePolicy, MAX_RECIPIENTS } from "../src/policy.js";

const SERA = "0x00000000000000000000000000000000000000aa";
const SPENDER = "0x00000000000000000000000000000000000000bb";
const USDC = "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238";
const MUM = "0x2222222222222222222222222222222222abcdef";

const base = {
  chainId: 11155111,
  seraAddress: SERA,
  permitSpender: SPENDER,
  tokens: [{ symbol: "USDC", address: USDC, perPaymentCapRaw: "50000000" }],
  recipients: [MUM],
  expiresAt: 1_800_000_000,
  owner: { user_id: "did:privy:user" },
};

type Cond = {
  field_source: string;
  field: string;
  operator: string;
  value: string | string[];
  typed_data?: unknown;
};
const conds = (rule: Record<string, unknown>) => rule.conditions as Cond[];
const find = (rule: Record<string, unknown>, source: string, field: string) =>
  conds(rule).find((c) => c.field_source === source && c.field === field);

describe("buildSeraAllowancePolicy", () => {
  const p = buildSeraAllowancePolicy(base);

  it("has swap, permit and transfer rules per token, all ALLOW", () => {
    expect(p.rules.map((r) => [r.method, r.action])).toEqual([
      ["eth_signTypedData_v4", "ALLOW"],
      ["eth_signTypedData_v4", "ALLOW"],
      ["eth_signTransaction", "ALLOW"],
    ]);
    expect(p.version).toBe("1.0");
    expect(p.chain_type).toBe("ethereum");
  });

  it("is owned by the user so changes need the user's signature", () => {
    expect(p).toMatchObject({ owner: { user_id: "did:privy:user" } });
    const q = buildSeraAllowancePolicy({ ...base, owner: { key_quorum_id: "kq_123" } });
    expect(q).toMatchObject({ owner_id: "kq_123" });
    expect("owner" in q).toBe(false);
  });

  it("pins the swap rule to Sera's contract, chain, token, cap and saved recipients", () => {
    const swap = p.rules[0];
    expect(find(swap, "ethereum_typed_data_domain", "chainId")?.value).toBe("11155111");
    expect(find(swap, "ethereum_typed_data_domain", "verifyingContract")?.value).toContain(
      getAddress(SERA),
    );
    expect(find(swap, "ethereum_typed_data_message", "maxInputAmount")).toMatchObject({
      operator: "lte",
      value: "50000000",
    });
    const rec = find(swap, "ethereum_typed_data_message", "recipient");
    expect(rec?.operator).toBe("in");
    expect(rec?.value).toEqual([getAddress(MUM), MUM.toLowerCase()]);
    expect(find(swap, "system", "current_unix_timestamp")).toMatchObject({
      operator: "lte",
      value: "1800000000",
    });
  });

  it("declares the Intent type exactly as Sera signs it", () => {
    const rec = find(p.rules[0], "ethereum_typed_data_message", "recipient") as Cond;
    expect(rec.typed_data).toEqual({
      types: { Intent: INTENT_FIELDS.map((f) => ({ ...f })) },
      primary_type: "Intent",
    });
  });

  it("caps transfers, forbids ETH value and pins recipients", () => {
    const t = p.rules[2];
    expect(find(t, "ethereum_transaction", "value")).toMatchObject({ operator: "eq", value: "0" });
    expect(find(t, "ethereum_calldata", "transfer.amount")).toMatchObject({
      operator: "lte",
      value: "50000000",
    });
    expect(find(t, "ethereum_calldata", "transfer.to")?.value).toContain(getAddress(MUM));
  });

  it("drops permits when no spender is given and transfers when disabled", () => {
    const q = buildSeraAllowancePolicy({
      ...base,
      permitSpender: undefined,
      allowTransfers: false,
    });
    expect(q.rules).toHaveLength(1);
  });

  it("rejects bad input", () => {
    expect(() => buildSeraAllowancePolicy({ ...base, recipients: [] })).toThrow();
    expect(() =>
      buildSeraAllowancePolicy({
        ...base,
        recipients: Array.from(
          { length: MAX_RECIPIENTS + 1 },
          (_, i) => `0x${(i + 1).toString(16).padStart(40, "0")}`,
        ),
      }),
    ).toThrow(/At most/);
    expect(() =>
      buildSeraAllowancePolicy({
        ...base,
        tokens: [{ ...base.tokens[0], perPaymentCapRaw: "1.5" }],
      }),
    ).toThrow();
    expect(() => buildSeraAllowancePolicy({ ...base, recipients: ["0xnope"] })).toThrow();
  });
});
