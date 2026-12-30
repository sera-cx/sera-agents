import { describe, expect, it, vi } from "vitest";
import SeraProtocolEvm from "../src/index.js";

const OWNER = "0x1111111111111111111111111111111111111111";
const OTHER = "0x2222222222222222222222222222222222222222";
const USDT = "0x3333333333333333333333333333333333333333";
const MYRT = "0x4444444444444444444444444444444444444444";
const SERA = "0x5555555555555555555555555555555555555555";

function quote(over: Partial<Record<string, unknown>> = {}, from = "1000000", rate = 4.2) {
  const out = String(Math.floor(Number(from) * rate));
  return {
    uuid: "q-1",
    route_params: {
      taker: OWNER,
      inputToken: USDT,
      outputToken: MYRT,
      maxInputAmount: from,
      minOutputAmount: out,
      recipient: OWNER,
      initialDepositAmount: from,
      uuid: "77",
      deadline: 1_900_000_000,
      ...over,
    },
    permit: null,
    expires_at: 1_900_000_000,
    quote_breakdown: { gas_cost_input_token: "1000" },
  };
}

function setup(
  opts: { quoteOver?: Record<string, unknown>; permit?: boolean; swapRes?: unknown } = {},
) {
  const calls: Array<{ path: string; body: any }> = [];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace("/api/v1", "");
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, body });
    const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200 });
    if (path === "/config")
      return json({ chain_id: 11155111, sera_address: SERA, vault_address: OTHER });
    if (path === "/swap/quote") {
      const q: any = quote({ recipient: body.recipient, ...opts.quoteOver }, body.from_amount);
      if (opts.permit)
        q.permit = {
          eip712: {
            domain: { name: "USDT", chainId: 11155111 },
            types: { EIP712Domain: [], Permit: [{ name: "value", type: "uint256" }] },
            primaryType: "Permit",
            message: { value: body.from_amount, deadline: 1_900_000_000 },
          },
        };
      return json(q);
    }
    if (path === "/swap")
      return json(opts.swapRes ?? { success: true, trade_id: 42, status: "pending" });
    return new Response("not found", { status: 404 });
  });
  const signed: any[] = [];
  const account = {
    _config: { chainId: 11155111 },
    getAddress: async () => OWNER,
    signTypedData: async (a: any) => {
      signed.push(a);
      return `0xsig${signed.length}`;
    },
  };
  const protocol = new SeraProtocolEvm(account, { fetch });
  return { protocol, calls, signed, account };
}

describe("SeraProtocolEvm", () => {
  it("quotes an exact-input swap without signing", async () => {
    const { protocol, signed } = setup();
    const q = await protocol.quoteSwap({
      tokenIn: USDT,
      tokenOut: MYRT,
      tokenInAmount: 1_000_000n,
    });
    expect(q).toEqual({
      fee: 0n,
      tokenInAmount: 1_000_000n,
      tokenOutAmount: 4_200_000n,
      seraGasInInputToken: 1000n,
    });
    expect(signed).toHaveLength(0);
  });

  it("signs the intent on Sera's domain and submits it", async () => {
    const { protocol, calls, signed } = setup();
    const r = await protocol.swap({
      tokenIn: USDT,
      tokenOut: MYRT,
      tokenInAmount: 1_000_000n,
      to: OTHER,
    });
    expect(r.hash).toBe("sera:trade:42");
    expect(r.tradeId).toBe("42");
    expect(signed[0].domain).toEqual({
      name: "Sera",
      version: "1",
      chainId: 11155111,
      verifyingContract: SERA,
    });
    expect(signed[0].message.recipient).toBe(OTHER);
    expect(calls.find((c) => c.path === "/swap/quote")?.body.gas_mode).toBe("receive_less");
    expect(calls.at(-1)).toEqual({ path: "/swap", body: { uuid: "q-1", signature: "0xsig1" } });
  });

  it("signs the permit without EIP712Domain in types", async () => {
    const { protocol, calls, signed } = setup({ permit: true });
    await protocol.swap({ tokenIn: USDT, tokenOut: MYRT, tokenInAmount: 1_000_000n });
    expect(Object.keys(signed[1].types)).toEqual(["Permit"]);
    expect(calls.at(-1)?.body).toMatchObject({
      permit_signature: "0xsig2",
      permit_deadline: 1_900_000_000,
    });
  });

  it("refuses to sign when Sera changes the recipient", async () => {
    const { protocol, signed } = setup({ quoteOver: { recipient: OTHER } });
    await expect(
      protocol.swap({ tokenIn: USDT, tokenOut: MYRT, tokenInAmount: 1_000_000n }),
    ).rejects.toThrow(/refusing to sign/);
    expect(signed).toHaveLength(0);
  });

  it("enforces minAmountOut", async () => {
    const { protocol } = setup();
    await expect(
      protocol.quoteSwap({
        tokenIn: USDT,
        tokenOut: MYRT,
        tokenInAmount: 1_000_000n,
        minAmountOut: 5_000_000n,
      }),
    ).rejects.toMatchObject({ name: "SwapError", reason: "COULD_NOT_MET_THRESHOLD" });
  });

  it("finds an input that covers an exact output", async () => {
    const { protocol } = setup();
    const q = await protocol.quoteSwap({
      tokenIn: USDT,
      tokenOut: MYRT,
      tokenOutAmount: 4_200_000n,
    });
    expect(q.tokenOutAmount >= 4_200_000n).toBe(true);
    expect(q.tokenOutAmount * 10_000n <= 4_200_000n * 10_050n).toBe(true);
  });

  it("enforces swapMaxFee against the gas Sera takes", async () => {
    const { protocol } = setup();
    await expect(
      protocol.swap(
        { tokenIn: USDT, tokenOut: MYRT, tokenInAmount: 1_000_000n },
        { swapMaxFee: 500n },
      ),
    ).rejects.toThrow(/maximum fee/);
  });

  it("requires a signing account for swap", async () => {
    const { protocol, account } = setup();
    (account as any).signTypedData = undefined;
    await expect(
      protocol.swap({ tokenIn: USDT, tokenOut: MYRT, tokenInAmount: 1n }),
    ).rejects.toThrow(/non read-only/);
  });

  it("reports a rejected swap", async () => {
    const { protocol } = setup({ swapRes: { success: false, error: "no_liquidity" } });
    await expect(
      protocol.swap({ tokenIn: USDT, tokenOut: MYRT, tokenInAmount: 1_000_000n }),
    ).rejects.toThrow(/no_liquidity/);
  });

  it("returns the approval spender from /config", async () => {
    const { protocol } = setup();
    expect(await protocol.getSpender()).toBe(OTHER);
  });
});
