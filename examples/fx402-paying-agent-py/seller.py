"""A paid API priced in Malaysian ringgit (MYRT), that any stablecoin can pay.

The seller wants MYRT. The buyer holds USDT (or any token Sera can route). The
x402 `fx` scheme lets the buyer sign one Sera swap intent that delivers the MYRT
price straight to the seller. The seller never touches the buyer's token.

Runs on Sepolia testnet with free test tokens. Needs an FX402 facilitator:
    npm -w x402-fx-facilitator start      # from the sera-agents repo root, :8403

Usage:
    export SELLER_ADDRESS='0x...'          # receives MYRT; needs no key and no funds
    uvicorn seller:app --port 4021

SPDX-License-Identifier: LicenseRef-Sera-Settlement
"""
from __future__ import annotations

import os
import sys
from datetime import datetime, timezone
from typing import Any

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from sera_fx import b64json, unb64json

PAY_TO = os.environ.get("SELLER_ADDRESS", "")
if not PAY_TO:
    sys.exit("Set SELLER_ADDRESS to an EVM address that should receive the (testnet) MYRT.")

NETWORK = os.environ.get("FX_NETWORK", "eip155:11155111")  # Sepolia
ASSET = os.environ.get("SELLER_ASSET", "0x66d3b49b587b970b5835751708136adb805f1fe4")  # Sera Sepolia MYRT, 6 dp
FACILITATOR = os.environ.get("FACILITATOR_URL", "http://127.0.0.1:8403").rstrip("/")
SERA_API = os.environ.get("SERA_API", "https://api-testnet.sera.cx/api/v1")

# Prices in MYRT atomic units (6 decimals). Sepolia gas is a flat ~1 USDT per swap,
# so testnet prices sit at tens of ringgit; on mainnet small payments are cheaper.
ROUTES: dict[str, dict[str, Any]] = {
    "/api/klang-valley-rent": {"price": 80_000_000, "description": "Klang Valley rent survey (demo data)"},
    "/api/supplier-check": {"price": 60_000_000, "description": "Malaysian supplier registry check (demo data)"},
}

app = FastAPI(title="FX402 demo seller (MYRT)")
http = httpx.AsyncClient(timeout=60.0)


def requirements_for(path: str) -> dict[str, Any]:
    return {
        "scheme": "fx",
        "network": NETWORK,
        "amount": str(ROUTES[path]["price"]),
        "asset": ASSET,
        "payTo": PAY_TO,
        "maxTimeoutSeconds": 120,
        "extra": {"assetTransferMethod": "sera-intent", "seraApi": SERA_API, "quoteUrl": f"{FACILITATOR}/fx/quote"},
    }


async def facilitator(path: str, payment: Any, req: dict[str, Any]) -> dict[str, Any]:
    r = await http.post(f"{FACILITATOR}{path}", json={"x402Version": 2, "paymentPayload": payment, "paymentRequirements": req})
    return r.json()


@app.middleware("http")
async def x402_fx(request: Request, call_next):
    path = request.url.path
    if path not in ROUTES:
        return await call_next(request)
    req = requirements_for(path)
    resource = {"url": str(request.url), "description": ROUTES[path]["description"], "mimeType": "application/json"}
    sig = request.headers.get("payment-signature")
    if not sig:
        pr = {"x402Version": 2, "error": "PAYMENT-SIGNATURE header is required", "resource": resource, "accepts": [req]}
        return JSONResponse(pr, status_code=402, headers={"PAYMENT-REQUIRED": b64json(pr)})
    try:
        payment = unb64json(sig)
    except Exception:
        return JSONResponse({"error": "malformed PAYMENT-SIGNATURE"}, status_code=400)

    v = await facilitator("/verify", payment, req)
    if not v.get("isValid"):
        return JSONResponse({"error": v.get("invalidReason", "invalid payment")}, status_code=402)
    response = await call_next(request)
    if response.status_code >= 400:
        return response  # don't charge for a failed request
    s = await facilitator("/settle", payment, req)
    if not s.get("success"):
        return JSONResponse({"error": s.get("errorReason", "settlement failed")}, status_code=402)
    response.headers["PAYMENT-RESPONSE"] = b64json(s)
    return response


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


@app.get("/api/klang-valley-rent")
def rent(area: str = "Petaling Jaya"):
    # Illustrative numbers for the demo, not a real survey.
    table = {
        "Petaling Jaya": {"studio": 1300, "two_bedroom": 2200},
        "Mont Kiara": {"studio": 2100, "two_bedroom": 3800},
        "Cheras": {"studio": 1000, "two_bedroom": 1700},
    }
    row = table.get(area, table["Petaling Jaya"])
    return {"area": area if area in table else "Petaling Jaya", "median_rent_myr": row, "demo_data": True, "issued_at": _now()}


@app.get("/api/supplier-check")
def supplier(name: str = "Syarikat Contoh Sdn Bhd"):
    return {"name": name, "registered": True, "status": "active", "demo_data": True, "checked_at": _now()}
