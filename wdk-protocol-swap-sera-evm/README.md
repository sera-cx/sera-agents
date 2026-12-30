# wdk-protocol-swap-sera-evm

Sera swap module for [WDK](https://docs.wdk.tether.io/) (Wallet Development Kit) by Tether.

It swaps one stablecoin for another on Sera's on-chain order book: USD₮ or USDC into MYRT, XSGD, EURC, JPYC, BRZ and the other local-currency stablecoins Sera lists. It implements WDK's `SwapProtocol` interface, so any WDK EVM wallet can use it the same way it uses the Velora or 1inch modules.

> **Trial software.** Ethereum mainnet and Sepolia only. You are responsible for your own transactions and for complying with the laws that apply to you. Settlement by Sera.cx.

## How it differs from a DEX swap module

- **No transaction from the wallet.** The wallet signs an EIP-712 `Intent` (plus an EIP-2612 `Permit` when the input token supports one). Sera's executor submits the trade. `fee` in the result is the wallet's native gas, which is `0n`.
- **Gas comes out of the trade.** With the default `gasMode: "receive_less"`, Sera deducts gas from the output. `seraGasInInputToken` reports it. On Ethereum this is about 1 USD per swap, so it suits swaps of tens of dollars and up. Use `swapMaxFee` (in input-token base units) to refuse swaps where gas is too high.
- **`hash`** is the settlement transaction hash when Sera reports one, otherwise `sera:trade:<id>`.
- **Tokens without permits** (USD₮ on Ethereum mainnet, for example) need one `approve` to the address from `getSpender()` before the first swap.

## Install

```bash
npm install wdk-protocol-swap-sera-evm @tetherto/wdk-wallet
```

## Use

```js
import WDK from "@tetherto/wdk";
import WalletManagerEvm from "@tetherto/wdk-wallet-evm";
import SeraProtocolEvm from "wdk-protocol-swap-sera-evm";

const wdk = new WDK(seedPhrase)
  .registerWallet("ethereum", WalletManagerEvm, { provider: "https://ethereum-rpc.publicnode.com" })
  .registerProtocol("ethereum", "sera", SeraProtocolEvm, { swapMaxFee: 2_000_000n }); // max 2 USD₮ of gas

const account = await wdk.getAccount("ethereum", 0);
const sera = account.getSwapProtocol("sera");

// 100 USD₮ → MYRT, sent to the account itself
const quote = await sera.quoteSwap({ tokenIn: USDT, tokenOut: MYRT, tokenInAmount: 100_000_000n });
const result = await sera.swap({ tokenIn: USDT, tokenOut: MYRT, tokenInAmount: 100_000_000n });

// Buy exactly 500 MYRT, paid in USD₮, delivered to someone else
await sera.swap({ tokenIn: USDT, tokenOut: MYRT, tokenOutAmount: 500_000_000n, to: recipient });
```

Every quote is checked before signing: the module refuses to sign if Sera's intent names a different taker, recipient, input or output token, spends more than `tokenInAmount`, or pays less than `minAmountOut`.

## Configuration

| Option             | Default          | Meaning                                                                        |
| ------------------ | ---------------- | ------------------------------------------------------------------------------ |
| `swapMaxFee`       | none             | Refuse swaps where Sera's gas, in input-token base units, is this much or more |
| `gasMode`          | `"receive_less"` | `"receive_less"` takes gas from the output; `"pay_more"` adds it to the input  |
| `intentTtlSeconds` | `300`            | How long a signed intent stays valid                                           |
| `seraApi`          | by chain         | Sera REST base URL. Known: chain 1 and 11155111                                |

## Test

```bash
npm test                       # unit tests, no network
PAYER_PRIVATE_KEY=0x… npm run smoke:sepolia   # live USD₮ → MYRT on Sepolia (test wallet only)
```

Sepolia smoke run, 19 December 2026: 2 USD₮ → 4.279539 MYRT, accepted by Sera as trade `41994c10-…`.

## Licence

Sera.cx Settlement Licence (see `LICENSE` in the repository root). Free to use, change and redistribute; exchanges settle on the Sera.cx Protocol.
