/**
 * Phase 0 proof: a Privy signer with a Sera policy pays through Sera on Sepolia.
 *
 * It proves, against the real Privy and Sera testnet APIs:
 *   1. Sera's server-side signer (a Privy key quorum) can sign a Sera Intent for
 *      a user's wallet, and Sera accepts it (POST /swap).
 *   2. Privy refuses to sign when the recipient is not saved, when the amount is
 *      over the cap, and when the request has no signer key at all.
 *   3. The policy cannot be changed with Sera's signer key alone; it needs the
 *      owner's key (the user, in production).
 *   4. Optionally, an ERC-20 transfer under the same policy (needs Sepolia ETH
 *      for gas and a Sera API key for /transfer).
 *
 * Run it on your own machine, with a Privy app you control. Testnet only.
 *
 *   npm run proof -w sera-guardian -- setup     # creates keys, quorum, policy, wallet
 *   # fund the printed wallet with Sepolia test USDC
 *   npm run proof -w sera-guardian -- run       # signs, checks the deny paths, swaps
 *   npm run proof -w sera-guardian -- run --dry-run      # everything except POST /swap
 *   npm run proof -w sera-guardian -- run --transfer     # also tries a transfer
 *
 * Env: PRIVY_APP_ID, PRIVY_APP_SECRET, PROOF_RECIPIENT (the saved recipient)
 * Optional: SERA_API_URL (default Sepolia), PROOF_FROM (USDC), PROOF_TO (MYRT),
 *   PROOF_AMOUNT (1), PROOF_STATE (./.privy-proof.json),
 *   SERA_API_KEY + SERA_API_SECRET (for --transfer).
 *
 * The state file holds the test owner and signer private keys. It is written
 * with mode 0600 and is gitignored. Never point this script at mainnet.
 */
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { PrivyClient } from "@privy-io/node";
import { getAddress, parseUnits, verifyTypedData } from "viem";
import {
  intentTypedDataForPrivy,
  intentTypedDataForViem,
  type SeraConfig,
  type SeraIntent,
} from "../src/intent.js";
import { buildSeraAllowancePolicy } from "../src/policy.js";

const SEPOLIA = 11155111;
const SERA_API_URL = (process.env.SERA_API_URL ?? "https://api-testnet.sera.cx/api/v1").replace(
  /\/$/,
  "",
);
const STATE_FILE = process.env.PROOF_STATE ?? ".privy-proof.json";
const FROM = process.env.PROOF_FROM ?? "USDC";
const TO = process.env.PROOF_TO ?? "MYRT";
const AMOUNT = process.env.PROOF_AMOUNT ?? "1";

interface State {
  ownerPublicKey: string;
  ownerPrivateKey: string;
  signerPublicKey: string;
  signerPrivateKey: string;
  keyQuorumId: string;
  policyId: string;
  walletId: string;
  walletAddress: string;
  permitSpender?: string;
  capRaw: string;
  recipient: string;
  expiresAt: number;
}

interface SeraToken {
  symbol: string;
  address: string;
  decimals: number;
}

interface SeraQuote {
  uuid: string;
  route_params: SeraIntent;
  permit?: {
    spender: string;
    eip712: {
      domain: Record<string, unknown>;
      types: Record<string, Array<{ name: string; type: string }>>;
      primaryType: string;
      message: Record<string, unknown> & { deadline: number };
    };
  } | null;
}

// ---- helpers ------------------------------------------------------------------

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Set ${name}`);
  return v;
}

function p256Pair() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return {
    publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    privateKey: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
  };
}

async function sera<T>(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  auth = false,
): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (auth) headers.authorization = `Bearer ${env("SERA_API_KEY")}:${env("SERA_API_SECRET")}`;
  const res = await fetch(`${SERA_API_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Sera ${method} ${path} -> ${res.status}: ${text.slice(0, 400)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

async function tokenBySymbol(symbol: string): Promise<SeraToken> {
  const { tokens } = await sera<{ tokens: SeraToken[] }>("GET", "/tokens");
  const t = tokens.find((x) => x.symbol.toUpperCase() === symbol.toUpperCase());
  if (!t)
    throw new Error(
      `Sera testnet has no ${symbol}. Available: ${tokens.map((x) => x.symbol).join(", ")}`,
    );
  return t;
}

function loadState(): State {
  if (!existsSync(STATE_FILE)) throw new Error(`No ${STATE_FILE}. Run "setup" first.`);
  return JSON.parse(readFileSync(STATE_FILE, "utf8")) as State;
}

function saveState(s: State) {
  writeFileSync(STATE_FILE, `${JSON.stringify(s, null, 2)}\n`, { mode: 0o600 });
}

const results: Array<{ check: string; ok: boolean; detail: string }> = [];
function record(check: string, ok: boolean, detail = "") {
  results.push({ check, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${check}${detail ? `  (${detail})` : ""}`);
}

async function expectRefused(check: string, fn: () => Promise<unknown>) {
  try {
    await fn();
    record(check, false, "Privy signed it, but it should have refused");
  } catch (e) {
    record(check, true, `refused: ${(e as Error).message.slice(0, 120)}`);
  }
}

function policyFor(
  s: Pick<State, "recipient" | "capRaw" | "expiresAt" | "permitSpender" | "ownerPublicKey">,
  config: SeraConfig,
  from: SeraToken,
) {
  return buildSeraAllowancePolicy({
    name: "Sera allowance (Sepolia proof)",
    chainId: config.chain_id,
    seraAddress: config.sera_address,
    permitSpender: s.permitSpender,
    tokens: [{ symbol: from.symbol, address: from.address, perPaymentCapRaw: s.capRaw }],
    recipients: [s.recipient],
    expiresAt: s.expiresAt,
    // In the proof the owner is a P-256 key standing in for the user. In the app
    // it is the user's Privy user id, so a change needs the user's own signature.
    owner: { public_key: s.ownerPublicKey },
  });
}

// ---- setup ------------------------------------------------------------------------

async function setup(privy: PrivyClient) {
  if (existsSync(STATE_FILE)) throw new Error(`${STATE_FILE} exists. Delete it to start over.`);
  const recipient = getAddress(env("PROOF_RECIPIENT"));
  const config = await sera<SeraConfig>("GET", "/config");
  if (config.chain_id !== SEPOLIA)
    throw new Error(
      `Refusing: Sera API at ${SERA_API_URL} is chain ${config.chain_id}, not Sepolia`,
    );
  const from = await tokenBySymbol(FROM);

  const owner = p256Pair();
  const signer = p256Pair();

  const quorum = await privy.keyQuorums().create({
    public_keys: [signer.publicKey],
    authorization_threshold: 1,
    display_name: "Sera assistant signer (proof)",
  });

  const base = {
    recipient,
    capRaw: (parseUnits(AMOUNT, from.decimals) * 2n).toString(),
    expiresAt: Math.floor(Date.now() / 1000) + 7 * 24 * 3600,
    ownerPublicKey: owner.publicKey,
  };
  // Rule conditions are built as plain JSON; Privy's TS union is stricter than the wire format.
  const policyBody = policyFor(base, config, from);
  const policy = await privy.policies().create({ ...policyBody, rules: policyBody.rules as never });

  const wallet = await privy.wallets().create({
    chain_type: "ethereum",
    owner: { public_key: owner.publicKey },
    additional_signers: [{ signer_id: quorum.id, override_policy_ids: [policy.id] }],
  });

  saveState({
    ...base,
    ownerPrivateKey: owner.privateKey,
    signerPublicKey: signer.publicKey,
    signerPrivateKey: signer.privateKey,
    keyQuorumId: quorum.id,
    policyId: policy.id,
    walletId: wallet.id,
    walletAddress: getAddress(wallet.address),
  });

  console.log(`Wallet ${wallet.address} (Privy id ${wallet.id})`);
  console.log(`Sera signer key quorum ${quorum.id}, policy ${policy.id}`);
  console.log(
    `Saved recipient ${recipient}, cap ${base.capRaw} raw ${from.symbol}, expires ${new Date(base.expiresAt * 1000).toISOString()}`,
  );
  console.log(
    `\nNext: send at least ${AMOUNT} test ${from.symbol} to ${wallet.address} on Sepolia (SeraDrip claim() or the testnet app's Claim), then run "run".`,
  );
}

// ---- run ------------------------------------------------------------------------

async function run(privy: PrivyClient, opts: { dryRun: boolean; transfer: boolean }) {
  const s = loadState();
  const config = await sera<SeraConfig>("GET", "/config");
  if (config.chain_id !== SEPOLIA)
    throw new Error(`Refusing: not Sepolia (chain ${config.chain_id})`);
  const [from, to] = await Promise.all([tokenBySymbol(FROM), tokenBySymbol(TO)]);
  const signerAuth = { authorization_private_keys: [s.signerPrivateKey] };
  const ownerAuth = { authorization_private_keys: [s.ownerPrivateKey] };

  const { timestamp } = await sera<{ timestamp: number }>("GET", "/system/time");
  const quote = await sera<SeraQuote>("POST", "/swap/quote", {
    from_token: from.address,
    to_token: to.address,
    from_amount: parseUnits(AMOUNT, from.decimals).toString(),
    owner_address: s.walletAddress,
    recipient: s.recipient,
    expiration: Number(timestamp) + 120,
    gas_mode: "receive_less",
  });
  record(
    "Sera quote with recipient set",
    getAddress(quote.route_params.recipient) === getAddress(s.recipient),
    `uuid ${quote.uuid}`,
  );

  // A wallet-funded swap carries an EIP-2612 permit. The first time we see one,
  // add the spender to the policy, which also proves that only the owner can.
  if (quote.permit && !s.permitSpender) {
    const next = { ...s, permitSpender: getAddress(quote.permit.spender) };
    const body = policyFor(next, config, from);
    const update = { name: body.name, rules: body.rules as never };
    await expectRefused("Policy change with Sera's signer key alone is refused", () =>
      privy.policies().update(s.policyId, { ...update, authorization_context: signerAuth }),
    );
    await privy.policies().update(s.policyId, { ...update, authorization_context: ownerAuth });
    record(
      "Policy change with the owner's key is accepted",
      true,
      `permit spender ${next.permitSpender}`,
    );
    Object.assign(s, next);
    saveState(s);
  }

  const intent = quote.route_params;
  const sign = (i: SeraIntent, auth: { authorization_private_keys: string[] } | undefined) =>
    privy
      .wallets()
      .ethereum()
      .signTypedData(s.walletId, {
        params: { typed_data: intentTypedDataForPrivy(config, i) as never },
        ...(auth ? { authorization_context: auth } : {}),
      });

  const signed = await sign(intent, signerAuth);
  const valid = await verifyTypedData({
    address: s.walletAddress as `0x${string}`,
    ...intentTypedDataForViem(config, intent),
    signature: signed.signature as `0x${string}`,
  });
  record(
    "Sera's signer signs the Intent for the user's wallet",
    valid,
    "signature recovers to the wallet",
  );

  const stranger = getAddress(`0x${randomBytes(20).toString("hex")}`);
  await expectRefused("Unsaved recipient is refused by Privy", () =>
    sign({ ...intent, recipient: stranger }, signerAuth),
  );
  await expectRefused("Amount over the cap is refused by Privy", () =>
    sign({ ...intent, maxInputAmount: (BigInt(s.capRaw) + 1n).toString() }, signerAuth),
  );
  await expectRefused("Request with no signer key is refused (app secret alone)", () =>
    sign(intent, undefined),
  );

  let permitFields: { permit_signature?: string; permit_deadline?: number } = {};
  if (quote.permit) {
    const p = quote.permit.eip712;
    const ps = await privy
      .wallets()
      .ethereum()
      .signTypedData(s.walletId, {
        params: {
          typed_data: {
            domain: p.domain,
            types: p.types,
            primary_type: p.primaryType,
            message: p.message,
          },
        },
        authorization_context: signerAuth,
      });
    record("Sera's signer signs the exact permit", true);
    permitFields = { permit_signature: ps.signature, permit_deadline: Number(p.message.deadline) };
  }

  if (opts.dryRun) {
    console.log("--dry-run: not submitting to Sera");
  } else {
    try {
      const r = await sera<Record<string, unknown>>("POST", "/swap", {
        uuid: quote.uuid,
        signature: signed.signature,
        ...permitFields,
      });
      record("Sera accepts the swap", r.success !== false, JSON.stringify(r).slice(0, 200));
    } catch (e) {
      record("Sera accepts the swap", false, (e as Error).message);
    }
  }

  if (opts.transfer) {
    const amount = parseUnits(AMOUNT, from.decimals).toString();
    const { tx } = await sera<{ tx: Record<string, string> }>(
      "POST",
      "/transfer",
      { token: from.address, to: s.recipient, amount, from_address: s.walletAddress.toLowerCase() },
      true,
    );
    const unsigned = {
      to: tx.to,
      data: tx.data,
      value: tx.value ?? "0x0",
      chain_id: Number(tx.chainId),
      nonce: tx.nonce,
      gas_limit: tx.gas,
      max_fee_per_gas: tx.maxFeePerGas,
      max_priority_fee_per_gas: tx.maxPriorityFeePerGas,
      type: 2 as const,
    };
    const st = await privy
      .wallets()
      .ethereum()
      .signTransaction(s.walletId, {
        params: { transaction: unsigned },
        authorization_context: signerAuth,
      });
    record(
      "Sera's signer signs a capped transfer to the saved recipient",
      Boolean(st.signed_transaction),
    );
    if (!opts.dryRun) {
      const sent = await sera<{ tx_hash: string }>(
        "POST",
        "/transfer/send",
        { raw_tx: st.signed_transaction },
        true,
      );
      record("Transfer broadcast", Boolean(sent.tx_hash), sent.tx_hash);
    }
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
}

// ---- main -------------------------------------------------------------------------

const [cmd, ...flags] = process.argv.slice(2);
const privy = new PrivyClient({ appId: env("PRIVY_APP_ID"), appSecret: env("PRIVY_APP_SECRET") });

if (cmd === "setup") await setup(privy);
else if (cmd === "run")
  await run(privy, { dryRun: flags.includes("--dry-run"), transfer: flags.includes("--transfer") });
else {
  console.log("Usage: privy-sepolia-proof.ts setup | run [--dry-run] [--transfer]");
  process.exitCode = 2;
}
