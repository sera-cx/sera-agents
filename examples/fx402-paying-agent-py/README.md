# FX402 paying agent (Python)

> **Trial software.** Sera FX402 is offered as-is, on a trial basis. You are responsible for your
> own transactions and for complying with the laws that apply to you. Settlement by Sera.cx.
> Source-available under the Sera.cx Settlement Licence (see the repo `LICENSE`), not an OSI licence.

An AI agent that pays for data **in whatever currency the seller asks for**. The seller prices its
API in Malaysian ringgit (MYRT). The agent holds USDT. It signs one Sera swap intent and Sera
delivers the ringgit to the seller. No bridge, no second wallet, no API key at the seller.

This is the cross-currency counterpart of the USDC-only `ai_x402_paying_agent` starter: same shape
(a Claude tool loop, a local seller, a `--direct` no-LLM mode), using the x402 `fx` scheme
([spec](../../x402/fx/scheme_fx.md)) instead of `exact`.

## How it works

```
you ── question ──▶ Claude ── fetch_paid_api ──▶ GET seller (priced 60 MYRT)
                                                   │ 402 + PAYMENT-REQUIRED (scheme "fx")
                                                   ▼
                     Sera /swap/quote: how much USDT buys >= 60 MYRT for the seller?
                     check: pays the seller, spends only USDT, under MAX_SPEND
                     sign Sera Intent (EIP-712) ── retry with PAYMENT-SIGNATURE
                                                   │ seller: facilitator /verify, serve, /settle
                                                   ▼
                     200 + data + PAYMENT-RESPONSE (sera:trade:<id>)
```

Safety checks before anything is signed (`sera_fx.py`):

- the quote must pay `payTo`, at least `amount` of `asset`, spend only your `INPUT_TOKEN`, from your wallet;
- the input amount must be under `MAX_SPEND` (per call, in your token);
- the network fee must be under `MAX_GAS_SHARE_BPS` of the payment (default 10%).

## Run it on Sepolia (free)

1. Install (Python 3.10+): `uv sync` (or `pip install -r requirements.txt`).
2. Make a throwaway Sepolia wallet and get Sera test tokens: open
   [app.testnet.sera.cx](https://app.testnet.sera.cx) and use **Claim**, or call `claim()` on
   SeraDrip `0x833BaB5F7854087fcf97d9edE79597A589F4730A`. You get USDT and MYRT.
3. Copy `.env.example` to `.env` and fill `PAYER_PRIVATE_KEY`, `SELLER_ADDRESS` (any address you
   control; it only receives), and `ANTHROPIC_API_KEY` for agent mode.
4. Start the FX402 facilitator (terminal 1, from the repo root): `npm install && npm -w x402-fx-facilitator start`
5. Start the seller (terminal 2): `uv run --env-file .env uvicorn seller:app --port 4021`
6. Run the agent (terminal 3):

```bash
uv run --env-file .env python fx402_paying_agent.py "Is Kedai Runcit Ali a registered Malaysian supplier?"
# payment only, no LLM:
uv run --env-file .env python fx402_paying_agent.py --direct "http://localhost:4021/api/supplier-check?name=Kedai%20Runcit%20Ali"
```

A real run on 2026-12-19 paid 15.62 USDT (1 USDT of it network fee) for a 60 MYRT call and settled
as `sera:trade:07897447-0235-4aff-bc60-e9ffa7bc4968`.

Sepolia gas is a flat ~1 USDT per swap, so the demo prices are tens of ringgit. Testnet liquidity
today: USDC→MYRT, USDC→USDT and USDT→MYRT.

## Use it in your own agent

```python
from eth_account import Account
from sera_fx import pay_and_fetch

resp, settlement = pay_and_fetch(url, Account.from_key(key), input_token="0x...", approve=lambda q, req: q.input_amount <= cap)
```

`approve` sees the quote (input amount, network fee) before anything is signed; return `False` to cancel.

## Files

| File | What |
|---|---|
| `fx402_paying_agent.py` | Claude tool loop (`claude-opus-5-5` by default, `CLAUDE_MODEL` to change; refusal fallback on) |
| `sera_fx.py` | `fx` payer: Sera quote, exact-output search, checks, EIP-712 signing, x402 headers |
| `seller.py` | FastAPI seller priced in MYRT, verifies and settles through the facilitator |
| `tests/` | `uv run pytest` (no network) |
