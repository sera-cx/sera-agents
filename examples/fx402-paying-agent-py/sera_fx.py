"""Pay an x402 `fx` challenge through Sera, from Python.

The seller names the token it wants (`asset`) and how much (`amount`). The payer
holds a different stablecoin (`input_token`). This module asks Sera for a quote
that delivers at least `amount` of `asset` to the seller, checks the quote did not
change who gets paid or what is spent, then signs Sera's EIP-712 `Intent`
(and an EIP-2612 permit when Sera asks for one). Sera's executor settles.

Port of x402-fx-facilitator/src/client.ts and quote.ts. Spec: x402/fx/scheme_fx_evm.md.

SPDX-License-Identifier: LicenseRef-Sera-Settlement
"""
from __future__ import annotations

import base64
import json
import time
from dataclasses import dataclass
from typing import Any, Callable

import httpx
from eth_account import Account
from eth_account.signers.local import LocalAccount

INTENT_TYPES = {
    "Intent": [
        {"name": "taker", "type": "address"},
        {"name": "inputToken", "type": "address"},
        {"name": "outputToken", "type": "address"},
        {"name": "maxInputAmount", "type": "uint256"},
        {"name": "minOutputAmount", "type": "uint256"},
        {"name": "recipient", "type": "address"},
        {"name": "initialDepositAmount", "type": "uint256"},
        {"name": "uuid", "type": "uint256"},
        {"name": "deadline", "type": "uint48"},
    ]
}

SERA_API_BY_CHAIN = {
    1: "https://api.sera.cx/api/v1",
    11155111: "https://api-testnet.sera.cx/api/v1",
}


class FxError(Exception):
    """Base class for payment errors the agent reports back instead of paying."""


class QuoteMismatchError(FxError):
    pass


class GasTooHighError(FxError):
    pass


class PaymentDeclinedError(FxError):
    pass


@dataclass
class FxQuote:
    quote_id: str
    intent: dict[str, Any]
    permit: dict[str, Any] | None
    input_amount: int
    output_amount: int
    gas_in_input: int | None
    gas_share_bps: int | None


def b64json(obj: Any) -> str:
    return base64.b64encode(json.dumps(obj, separators=(",", ":")).encode()).decode()


def unb64json(s: str) -> Any:
    return json.loads(base64.b64decode(s))


def chain_id_of(network: str) -> int:
    if not network.startswith("eip155:"):
        raise FxError(f"unsupported network {network}")
    return int(network.split(":", 1)[1])


class SeraClient:
    def __init__(self, base_url: str, http: httpx.Client | None = None):
        self.base_url = base_url.rstrip("/")
        self.http = http or httpx.Client(timeout=30.0)
        self._config: dict[str, Any] | None = None

    def _call(self, method: str, path: str, body: Any = None) -> Any:
        r = self.http.request(method, self.base_url + path, json=body)
        if r.status_code >= 400:
            raise FxError(f"Sera {path} failed: HTTP {r.status_code}: {r.text[:300]}")
        return r.json()

    def config(self) -> dict[str, Any]:
        if self._config is None:
            self._config = self._call("GET", "/config")
        return self._config

    def quote(self, **req: Any) -> dict[str, Any]:
        return self._call("POST", "/swap/quote", req)


def _gas_in_input(q: dict[str, Any]) -> int | None:
    # Sera reports gas in input-token atomic units as quote_breakdown.gas_cost_input_token.
    for src, key in (("quote_breakdown", "gas_cost_input_token"), ("fee_breakdown", "gas_cost_raw")):
        v = (q.get(src) or {}).get(key)
        if v is not None and str(v).isdigit():
            return int(v)
    return None


def quote_exact_output(
    sera: SeraClient,
    requirements: dict[str, Any],
    payer: str,
    input_token: str,
    *,
    max_attempts: int = 5,
    tolerance_bps: int = 50,
    max_gas_share_bps: int = 1000,
    now: Callable[[], float] = time.time,
) -> FxQuote:
    """Find an input amount whose signed minOutputAmount covers `requirements.amount`.

    Sera quotes exact input, so probe with the target, then scale by the observed
    rate until the output lands within `tolerance_bps` above the target.
    """
    target = int(requirements["amount"])
    if target <= 0:
        raise FxError("amount must be > 0")
    expiration = int(now()) + int(requirements["maxTimeoutSeconds"])
    tol = tolerance_bps
    amount_in = target
    best: dict[str, Any] | None = None
    for _ in range(max_attempts):
        q = sera.quote(
            from_token=input_token,
            to_token=requirements["asset"],
            from_amount=str(amount_in),
            owner_address=payer,
            recipient=requirements["payTo"],
            expiration=expiration,
            gas_mode="pay_more",
        )
        out = int(q["route_params"]["minOutputAmount"])
        if out >= target:
            best = q
            if out * 10_000 <= target * (10_000 + tol):
                break
        if out == 0:
            amount_in *= 10
            continue
        want = target * (20_000 + tol)
        nxt = -(-amount_in * want // (out * 20_000))  # ceil
        amount_in = nxt if nxt != amount_in else amount_in + 1
    if best is None:
        raise FxError("could not find an input amount that covers the price")

    rp = best["route_params"]
    input_amount = int(rp["maxInputAmount"])
    gas = _gas_in_input(best)
    share = gas * 10_000 // input_amount if gas is not None and input_amount > 0 else None
    if share is not None and share > max_gas_share_bps:
        raise GasTooHighError(
            f"network fee is {share / 100:.1f}% of this payment (limit {max_gas_share_bps / 100:.1f}%)"
        )
    return FxQuote(
        quote_id=best["uuid"],
        intent=rp,
        permit=best.get("permit"),
        input_amount=input_amount,
        output_amount=int(rp["minOutputAmount"]),
        gas_in_input=gas,
        gas_share_bps=share,
    )


def _intent_message(i: dict[str, Any]) -> dict[str, Any]:
    return {
        "taker": i["taker"],
        "inputToken": i["inputToken"],
        "outputToken": i["outputToken"],
        "maxInputAmount": int(i["maxInputAmount"]),
        "minOutputAmount": int(i["minOutputAmount"]),
        "recipient": i["recipient"],
        "initialDepositAmount": int(i["initialDepositAmount"]),
        "uuid": int(i["uuid"]),
        "deadline": int(i["deadline"]),
    }


def check_quote(q: FxQuote, requirements: dict[str, Any], payer: str, input_token: str) -> None:
    """Never sign an intent that pays someone else, spends another token, or pays too little."""
    i = q.intent
    eq = lambda a, b: str(a).lower() == str(b).lower()  # noqa: E731
    if not (
        eq(i["taker"], payer)
        and eq(i["recipient"], requirements["payTo"])
        and eq(i["outputToken"], requirements["asset"])
        and eq(i["inputToken"], input_token)
        and int(i["minOutputAmount"]) >= int(requirements["amount"])
    ):
        raise QuoteMismatchError("Sera quote does not match the payment requirements; refusing to sign")


def create_fx_payment(
    requirements: dict[str, Any],
    account: LocalAccount,
    input_token: str,
    *,
    resource: Any = None,
    sera: SeraClient | None = None,
    approve: Callable[[FxQuote, dict[str, Any]], bool] | None = None,
    max_gas_share_bps: int = 1000,
) -> dict[str, Any]:
    """Build the x402 v2 PaymentPayload for one `fx` requirement."""
    chain_id = chain_id_of(requirements["network"])
    extra = requirements.get("extra") or {}
    sera = sera or SeraClient(extra.get("seraApi") or SERA_API_BY_CHAIN[chain_id])
    cfg = sera.config()
    if int(cfg["chain_id"]) != chain_id:
        raise FxError("Sera API is on a different chain than the requirements")

    q = quote_exact_output(sera, requirements, account.address, input_token, max_gas_share_bps=max_gas_share_bps)
    check_quote(q, requirements, account.address, input_token)
    if approve is not None and not approve(q, requirements):
        raise PaymentDeclinedError("payment not approved")

    domain = {"name": "Sera", "version": "1", "chainId": chain_id, "verifyingContract": cfg["sera_address"]}
    sig = Account.sign_typed_data(account.key, domain, INTENT_TYPES, _intent_message(q.intent))
    payload: dict[str, Any] = {"quoteId": q.quote_id, "intent": q.intent, "signature": "0x" + sig.signature.hex().removeprefix("0x")}

    if q.permit and q.permit.get("eip712"):
        p = q.permit["eip712"]
        types = {k: v for k, v in p["types"].items() if k != "EIP712Domain"}
        psig = Account.sign_typed_data(account.key, p["domain"], types, p["message"])
        payload["permit"] = {"signature": "0x" + psig.signature.hex().removeprefix("0x"), "deadline": int(p["message"]["deadline"])}

    return {"x402Version": 2, "resource": resource, "accepted": requirements, "payload": payload}


def pay_and_fetch(
    url: str,
    account: LocalAccount,
    input_token: str,
    *,
    http: httpx.Client | None = None,
    approve: Callable[[FxQuote, dict[str, Any]], bool] | None = None,
    max_gas_share_bps: int = 1000,
) -> tuple[httpx.Response, dict[str, Any] | None]:
    """GET `url`; on a 402 that offers `fx`, pay in `input_token` and retry once.

    Returns the final response and the decoded PAYMENT-RESPONSE (settlement), if any.
    """
    http = http or httpx.Client(timeout=60.0, follow_redirects=True)
    first = http.get(url)
    if first.status_code != 402:
        return first, None
    header = first.headers.get("payment-required")
    pr = unb64json(header) if header else first.json()
    fx = next((a for a in pr.get("accepts", []) if a.get("scheme") == "fx"), None)
    if fx is None:
        raise FxError("seller does not accept the fx scheme")
    payment = create_fx_payment(
        fx, account, input_token, resource=pr.get("resource"), approve=approve, max_gas_share_bps=max_gas_share_bps
    )
    paid = http.get(url, headers={"PAYMENT-SIGNATURE": b64json(payment)})
    pres = paid.headers.get("payment-response")
    return paid, (unb64json(pres) if pres else None)
