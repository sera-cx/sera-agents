/**
 * Sepolia smoke test: quote and swap USD₮ → MYRT through the WDK module.
 * PAYER_PRIVATE_KEY=0x… (testnet only) AMOUNT=2000000 npx tsx scripts/sepolia-smoke.ts
 *
 * The account here is a minimal stand-in for a WDK EVM account (getAddress +
 * signTypedData in the ethers shape that @tetherto/wdk-wallet-evm exposes).
 */
import { privateKeyToAccount } from "viem/accounts";
import SeraProtocolEvm from "../src/index.js";

const USDT = "0x8365421d0e1b316fc6398d21be162992216bf2ad";
const MYRT = "0x66d3b49b587b970b5835751708136adb805f1fe4";

const key = process.env.PAYER_PRIVATE_KEY as `0x${string}` | undefined;
if (!key) throw new Error("set PAYER_PRIVATE_KEY (Sepolia test wallet only)");
const signer = privateKeyToAccount(key);
const account = {
  _config: { chainId: 11155111 },
  getAddress: async () => signer.address,
  signTypedData: ({ domain, types, message }: { domain: any; types: any; message: any }) =>
    signer.signTypedData({ domain, types, primaryType: Object.keys(types)[0], message }),
};

const sera = new SeraProtocolEvm(account);
const amount = BigInt(process.env.AMOUNT ?? "2000000");
const quote = await sera.quoteSwap({ tokenIn: USDT, tokenOut: MYRT, tokenInAmount: amount });
console.log("quote", quote);
if (process.env.QUOTE_ONLY) process.exit(0);
const result = await sera.swap({ tokenIn: USDT, tokenOut: MYRT, tokenInAmount: amount });
console.log("swap", result);
