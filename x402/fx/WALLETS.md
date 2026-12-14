# Wallets and FX402

What a payer's wallet must be able to do, and how to let an agent pay without a tap each time.

## What gets signed

1. **Sera `Intent`** (EIP-712, `eth_signTypedData_v4`), domain `{ name: "Sera", version: "1", chainId, verifyingContract: <Sera contract> }`.
2. **EIP-2612 `Permit`** for the input token, when the quote includes one. It covers exactly
   `initialDepositAmount`, so no unlimited `approve` is needed.

No transaction is sent and no ETH is needed when the token supports permits (USDC, EURC, EURT
on Sera). Tokens without permit need one `approve` transaction first.

## Wallet types

| Wallet                                                        | Works? | Notes                                                                      |
| ------------------------------------------------------------- | ------ | -------------------------------------------------------------------------- |
| EOA (MetaMask, Rabby, Privy embedded, local key)              | Yes    | ECDSA                                                                      |
| Deployed smart wallet (Safe, Coinbase Smart Wallet, ERC-4337) | Yes    | EIP-1271; facilitator needs `RPC_URL_<chainId>` to verify                  |
| EIP-7702 delegated EOA                                        | Yes    | Verified as EIP-1271 by Sera                                               |
| Smart wallet **not yet deployed** (EIP-6492 signature)        | **No** | Rejected with `invalid_fx_evm_undeployed_wallet`. Deploy the wallet first. |

## Privy: let an agent pay inside limits

Give the agent a Privy session signer on the user's wallet, and attach a policy that only allows
Sera `Intent` signatures on Sera's contract, to approved recipients, up to a cap. Everything else
is denied by default.

Replace the placeholders: chain id (`1` mainnet, `11155111` Sepolia), the Sera contract from
`GET {seraApi}/config` (`sera_address`), the recipient allow-list, and the cap in the input
token's atomic units. The `types` block must match what the client sends exactly, including
field order, or Privy will not match the rule.

```json
{
  "version": "1.0",
  "name": "Sera FX402 agent payments",
  "chain_type": "ethereum",
  "rules": [
    {
      "name": "Sera Intent: allowed recipients, capped input",
      "method": "eth_signTypedData_v4",
      "action": "ALLOW",
      "conditions": [
        {
          "field_source": "ethereum_typed_data_domain",
          "field": "chainId",
          "operator": "eq",
          "value": "11155111"
        },
        {
          "field_source": "ethereum_typed_data_domain",
          "field": "verifyingContract",
          "operator": "eq",
          "value": "<sera_address>"
        },
        {
          "field_source": "ethereum_typed_data_message",
          "typed_data": {
            "types": {
              "Intent": [
                { "name": "taker", "type": "address" },
                { "name": "inputToken", "type": "address" },
                { "name": "outputToken", "type": "address" },
                { "name": "maxInputAmount", "type": "uint256" },
                { "name": "minOutputAmount", "type": "uint256" },
                { "name": "recipient", "type": "address" },
                { "name": "initialDepositAmount", "type": "uint256" },
                { "name": "uuid", "type": "uint256" },
                { "name": "deadline", "type": "uint48" }
              ]
            },
            "primary_type": "Intent"
          },
          "field": "recipient",
          "operator": "in",
          "value": ["<seller 1>", "<seller 2>"]
        },
        {
          "field_source": "ethereum_typed_data_message",
          "typed_data": {
            "types": {
              "Intent": [
                { "name": "taker", "type": "address" },
                { "name": "inputToken", "type": "address" },
                { "name": "outputToken", "type": "address" },
                { "name": "maxInputAmount", "type": "uint256" },
                { "name": "minOutputAmount", "type": "uint256" },
                { "name": "recipient", "type": "address" },
                { "name": "initialDepositAmount", "type": "uint256" },
                { "name": "uuid", "type": "uint256" },
                { "name": "deadline", "type": "uint48" }
              ]
            },
            "primary_type": "Intent"
          },
          "field": "maxInputAmount",
          "operator": "lte",
          "value": "50000000"
        }
      ]
    },
    {
      "name": "Exact permits to Sera only",
      "method": "eth_signTypedData_v4",
      "action": "ALLOW",
      "conditions": [
        {
          "field_source": "ethereum_typed_data_message",
          "typed_data": {
            "types": {
              "Permit": [
                { "name": "owner", "type": "address" },
                { "name": "spender", "type": "address" },
                { "name": "value", "type": "uint256" },
                { "name": "nonce", "type": "uint256" },
                { "name": "deadline", "type": "uint256" }
              ]
            },
            "primary_type": "Permit"
          },
          "field": "spender",
          "operator": "eq",
          "value": "<spender from Sera's permit envelope>"
        },
        {
          "field_source": "ethereum_typed_data_message",
          "typed_data": {
            "types": {
              "Permit": [
                { "name": "owner", "type": "address" },
                { "name": "spender", "type": "address" },
                { "name": "value", "type": "uint256" },
                { "name": "nonce", "type": "uint256" },
                { "name": "deadline", "type": "uint256" }
              ]
            },
            "primary_type": "Permit"
          },
          "field": "value",
          "operator": "lte",
          "value": "50000000"
        }
      ]
    }
  ]
}
```

Per-transaction caps live in the policy. Daily or monthly totals and approval tiers belong in the
Sera Agent's own guard service, which sits in front of the Privy signer (see the Sera Agent
architecture doc). Check the policy against Privy's current docs before production:
https://docs.privy.io/controls/policies/example-policies/ethereum
