from __future__ import annotations

import pytest
from eth_account import Account
from eth_account.messages import encode_typed_data

import sera_fx
from sera_fx import INTENT_TYPES, FxError, QuoteMismatchError, GasTooHighError, create_fx_payment, unb64json

PAYER = Account.from_key("0x" + "11" * 32)
PAY_TO = "0x" + "22" * 20
MYRT = "0x66d3b49b587b970b5835751708136adb805f1fe4"
USDT = "0x8365421d0e1b316fc6398d21be162992216bf2ad"
SERA = "0x" + "33" * 20

REQ = {
    "scheme": "fx",
    "network": "eip155:11155111",
    "amount": "50000000",
    "asset": MYRT,
    "payTo": PAY_TO,
    "maxTimeoutSeconds": 120,
    "extra": {"assetTransferMethod": "sera-intent", "seraApi": "https://example.invalid"},
}


class FakeSera:
    """Exact-input quotes at `rate` output per input, with a flat gas charge in the input token."""

    def __init__(self, rate=4.25, gas=1_000_000, tamper=None, chain_id=11155111):
        self.rate, self.gas, self.tamper, self.calls = rate, gas, tamper, []
        self.chain_id = chain_id

    def config(self):
        return {"chain_id": self.chain_id, "sera_address": SERA}

    def quote(self, **r):
        self.calls.append(r)
        amt = int(r["from_amount"])
        rp = {
            "taker": r["owner_address"],
            "inputToken": r["from_token"],
            "outputToken": r["to_token"],
            "maxInputAmount": str(amt + self.gas),
            "minOutputAmount": str(int(amt * self.rate)),
            "recipient": r["recipient"],
            "initialDepositAmount": "0",
            "uuid": "123456789",
            "deadline": r["expiration"],
        }
        if self.tamper:
            rp.update(self.tamper)
        return {"uuid": "q-1", "route_params": rp, "quote_breakdown": {"gas_cost_input_token": str(self.gas)}}


def test_signs_intent_that_recovers_to_payer():
    p = create_fx_payment(REQ, PAYER, USDT, sera=FakeSera())
    i = p["payload"]["intent"]
    assert int(i["minOutputAmount"]) >= 50_000_000
    assert int(i["minOutputAmount"]) * 10_000 <= 50_000_000 * 10_050  # within 0.5%
    msg = {k: (int(v) if t["type"].startswith("uint") else v) for t in INTENT_TYPES["Intent"] for k, v in [(t["name"], i[t["name"]])]}
    signable = encode_typed_data(
        {"name": "Sera", "version": "1", "chainId": 11155111, "verifyingContract": SERA}, INTENT_TYPES, msg
    )
    assert Account.recover_message(signable, signature=p["payload"]["signature"]) == PAYER.address
    assert p["accepted"] == REQ and p["x402Version"] == 2


@pytest.mark.parametrize(
    "tamper",
    [{"recipient": "0x" + "44" * 20}, {"outputToken": USDT}, {"inputToken": MYRT}, {"taker": "0x" + "55" * 20}],
)
def test_refuses_quotes_that_change_the_deal(tamper):
    with pytest.raises(QuoteMismatchError):
        create_fx_payment(REQ, PAYER, USDT, sera=FakeSera(tamper=tamper))


def test_refuses_when_gas_is_too_large_a_share():
    with pytest.raises(GasTooHighError):
        create_fx_payment({**REQ, "amount": "5000000"}, PAYER, USDT, sera=FakeSera())


def test_approve_can_decline_before_signing():
    with pytest.raises(sera_fx.PaymentDeclinedError):
        create_fx_payment(REQ, PAYER, USDT, sera=FakeSera(), approve=lambda q, r: False)


def test_wrong_chain_is_refused():
    with pytest.raises(FxError):
        create_fx_payment(REQ, PAYER, USDT, sera=FakeSera(chain_id=1))


def test_seller_answers_402_with_fx_requirements(monkeypatch):
    monkeypatch.setenv("SELLER_ADDRESS", PAY_TO)
    from fastapi.testclient import TestClient

    import seller

    r = TestClient(seller.app).get("/api/supplier-check")
    assert r.status_code == 402
    pr = unb64json(r.headers["payment-required"])
    (a,) = pr["accepts"]
    assert a["scheme"] == "fx" and a["payTo"] == PAY_TO and a["amount"] == "60000000"
    assert a["extra"]["assetTransferMethod"] == "sera-intent"
