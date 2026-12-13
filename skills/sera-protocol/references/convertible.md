# Convertible: move between currencies at a fair rate

Use this when the builder wants FX conversion, treasury rebalancing, rate
alerts, or orders that fill at a target price. Sera quotes and settles swaps
between 40+ fiat-backed stablecoins.

## What you can build

| Product | How Sera does it |
| --- | --- |
| Instant FX conversion | `sera.get_quote` then `sera.execute_swap`; gas is taken from the swap |
| Rate checker or alert | Keyless tools `rates`, `mid`, `compare_fx`, `fx_quote_diff` on `https://agents.sera.cx/mcp` |
| Treasury rebalancer | `sera.treasury_value`, `sera.rebalance_plan`, then one swap per suggested trade |
| Order at a target rate | A Vault-funded limit order (Set Rate): `sera.build_deposit`, `sera.place_order` |

## Where to read

- SeraPay Swap and Set Rate guides: <https://pay.sera.cx>
- Protocol docs: [Swaps](https://docs.sera.cx/swaps/), [Limit orders](https://docs.sera.cx/limit-orders/), [The Vault](https://docs.sera.cx/vault/), [Fees](https://docs.sera.cx/fees/), [Supported pairs](https://docs.sera.cx/currency-pairs/)
- Open source: [`FREE-FX-Rates-by-Sera.CX`](https://github.com/sera-cx/FREE-FX-Rates-by-Sera.CX), [`examples/treasury-rebalancer`](https://github.com/sera-cx/sera-agents/tree/main/examples/treasury-rebalancer), [`templates/market-maker`](https://github.com/sera-cx/sera-agents/tree/main/templates/market-maker)

## Recipe: convert 100 USDC to MYRT if the rate is fair (Sepolia)

Prerequisites: as in the spendable recipe (`SERA_NETWORK=sepolia`,
`SERA_SIGNER_MODE=external`, a funded test wallet).

Prompt to the agent:

> Convert 100 USDC to MYRT, but only if Sera is within 0.5% of the market mid.

Tool calls:

1. `sera.get_quote` with `from: "USDC"`, `to: "MYRT"`, `amount: "100"`,
   `simulate: true` — a read-only price probe.
2. `sera.compare_to_external_fx` (or the keyless `compare_fx`) for USD/MYR —
   compare Sera's rate with external mids.
3. If the gap is above 0.5%, stop and report it. Otherwise show the user the
   rate, MYRT out, fees and expiry, and ask for explicit confirmation.
4. `sera.get_quote` again without `simulate`, with `owner_address`.
5. The wallet signs `route_params`; then `sera.execute_swap`.
6. `sera.get_balances` to show the new MYRT balance.

Expected result: the wallet holds about 100 USDC worth of MYRT, less fees, and
the agent reports the executed rate next to the external mid.

## Gotchas

- A `simulate: true` quote uses the burn address and can never be executed.
- Limit orders need a Vault deposit first, and settlement gas is paid in ETH
  from the wallet. Frozen Vault balances are not spendable until the order
  fills or is cancelled.
- Live pairs come from `GET /markets` (`sera.get_markets`); do not assume a
  pair exists because both tokens are listed.
- Keep amounts as strings or integer minor units; never use JavaScript floating
  point for settlement maths.
