"""AI FX402 paying agent: pays for data in whatever currency the seller prices it in.

Ask a question. Claude picks a paid API and calls a fetch tool. The API answers
`402 Payment Required` priced in Malaysian ringgit (MYRT). The agent holds USDT,
so it asks Sera for a quote, shows the cost, checks it against a budget, signs
one swap intent, and Sera delivers the ringgit to the seller. One signature,
no bridging, no second wallet.

Runs on Sepolia testnet with free test tokens (see README.md).

Usage:
    uvicorn seller:app --port 4021        # terminal 1: your paid API priced in MYRT
    python fx402_paying_agent.py "What does a two-bedroom rent for in Mont Kiara?"
    python fx402_paying_agent.py --direct "http://localhost:4021/api/supplier-check"

SPDX-License-Identifier: LicenseRef-Sera-Settlement
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from decimal import Decimal

import httpx
from eth_account import Account

from sera_fx import FxError, FxQuote, pay_and_fetch

SELLER = os.environ.get("SELLER_URL", "http://localhost:4021")
INPUT_TOKEN = os.environ.get("INPUT_TOKEN", "0x8365421d0e1b316fc6398d21be162992216bf2ad")  # Sera Sepolia USDT
INPUT_DECIMALS = int(os.environ.get("INPUT_DECIMALS", "6"))
INPUT_SYMBOL = os.environ.get("INPUT_SYMBOL", "USDT")

SYSTEM_PROMPT = f"""You are a data agent with a stablecoin wallet holding {INPUT_SYMBOL}. You can call paid
APIs. When one answers HTTP 402, your fetch tool pays it: Sera swaps your {INPUT_SYMBOL} into the
currency the seller asked for and delivers it to the seller. The tool reports what was paid.

Available paid endpoints (priced in Malaysian ringgit, MYRT, on Sepolia testnet):

1. Klang Valley rent survey: 80 MYRT per call
   GET {SELLER}/api/klang-valley-rent?area=<Petaling Jaya|Mont Kiara|Cheras>
2. Malaysian supplier registry check: 60 MYRT per call
   GET {SELLER}/api/supplier-check?name=<company name>

Call fetch_paid_api only when the question needs one of these. Answer from the returned data,
say it is demo data, and tell the user what the call cost in {INPUT_SYMBOL}. If no endpoint fits,
say so instead of paying."""

TOOLS = [
    {
        "name": "fetch_paid_api",
        "description": (
            "Fetch a URL. If the API answers 402 with an fx (cross-currency) price, pay it from the "
            f"agent's {INPUT_SYMBOL} through Sera, within the spending cap. Returns the response body "
            "and a payment summary."
        ),
        "input_schema": {
            "type": "object",
            "properties": {"url": {"type": "string", "description": "Full URL, including query parameters."}},
            "required": ["url"],
            "additionalProperties": False,
        },
        "strict": True,
    }
]


def fmt(atomic: int, decimals: int = INPUT_DECIMALS) -> str:
    return f"{Decimal(atomic) / (Decimal(10) ** decimals):f}"


def paid_fetch(url: str, private_key: str, max_spend: Decimal) -> str:
    """Pay-and-fetch with a hard per-call cap in the input token. Returns text for the model."""
    account = Account.from_key(private_key)
    cap = int(max_spend * (10**INPUT_DECIMALS))
    spent: dict[str, int] = {}

    def approve(q: FxQuote, req: dict) -> bool:
        print(
            f"  quote: pay {fmt(q.input_amount)} {INPUT_SYMBOL} -> seller gets >= {req['amount']} atomic of {req['asset']}"
            + (f" (network fee {fmt(q.gas_in_input)} {INPUT_SYMBOL})" if q.gas_in_input is not None else ""),
            file=sys.stderr,
        )
        if q.input_amount > cap:
            print(f"  refused: above the {max_spend} {INPUT_SYMBOL} per-call cap", file=sys.stderr)
            return False
        spent["input"] = q.input_amount
        return True

    max_gas = int(os.environ.get("MAX_GAS_SHARE_BPS", "1000"))
    with httpx.Client(timeout=90.0, follow_redirects=True) as http:
        try:
            resp, settlement = pay_and_fetch(url, account, INPUT_TOKEN, http=http, approve=approve, max_gas_share_bps=max_gas)
        except FxError as exc:
            return f"Payment not made: {exc}. Raise MAX_SPEND or MAX_GAS_SHARE_BPS only if this is intended."
    if resp.status_code != 200:
        return f"Request failed: HTTP {resp.status_code}: {resp.text[:300]}"
    try:
        out = {"data": resp.json()}
    except ValueError:
        out = {"data": resp.text[:2000]}
    if settlement:
        out["payment"] = {
            "paid": f"{fmt(spent.get('input', 0))} {INPUT_SYMBOL} (at most)",
            "settled": settlement.get("success"),
            "reference": settlement.get("transaction"),
        }
    return json.dumps(out)


def run_agent(question: str, private_key: str, max_spend: Decimal) -> None:
    import anthropic

    client = anthropic.Anthropic()
    model = os.environ.get("CLAUDE_MODEL", "claude-opus-5-5")
    messages: list = [{"role": "user", "content": question}]

    while True:
        response = client.beta.messages.create(
            model=model,
            max_tokens=16000,
            system=SYSTEM_PROMPT,
            tools=TOOLS,
            messages=messages,
            output_config={"effort": os.environ.get("CLAUDE_EFFORT", "medium")},
            # If Claude declines a turn, the API retries it on a fallback model.
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )
        if response.stop_reason == "refusal":
            sys.exit("Claude declined this request.")
        if response.stop_reason != "tool_use":
            for block in response.content:
                if block.type == "text":
                    print(block.text)
            return

        messages.append({"role": "assistant", "content": response.content})
        results = []
        for block in response.content:
            if block.type == "tool_use":
                url = block.input["url"]
                print(f"-> fetching (paying if challenged): {url}", file=sys.stderr)
                results.append({"type": "tool_result", "tool_use_id": block.id, "content": paid_fetch(url, private_key, max_spend)})
        messages.append({"role": "user", "content": results})


def main() -> None:
    parser = argparse.ArgumentParser(description="AI agent that pays in any currency via x402 fx (Sera)")
    parser.add_argument("question", nargs="?", help="Question for the agent")
    parser.add_argument("--direct", metavar="URL", help="Skip the LLM: pay and fetch this URL (wallet only)")
    args = parser.parse_args()

    key = os.environ.get("PAYER_PRIVATE_KEY")
    if not key:
        sys.exit("Set PAYER_PRIVATE_KEY to a Sepolia test wallet holding Sera test USDT (see README).")
    max_spend = Decimal(os.environ.get("MAX_SPEND", "25"))

    if args.direct:
        result = paid_fetch(args.direct, key, max_spend)
        try:
            print(json.dumps(json.loads(result), indent=2))
        except json.JSONDecodeError:
            print(result)
        return
    if not args.question:
        parser.error("Provide a question, or use --direct <URL>")
    run_agent(args.question, key, max_spend)


if __name__ == "__main__":
    main()
