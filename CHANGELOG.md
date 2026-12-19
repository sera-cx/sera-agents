# Changelog

All notable changes to `sera-agents` are documented in this file.

## [Unreleased]

### Added — Tether WDK swap module
- `wdk-protocol-swap-sera-evm/` (v0.1.0): WDK `SwapProtocol` implementation for Sera. Signs Sera `Intent` (+ EIP-2612 `Permit`) and submits it; no wallet transaction, gas taken from the output by default. Refuses quotes that change taker, recipient, tokens or amounts; `minAmountOut`, `swapMaxFee`, exact-output search; `getSpender()` for non-permit tokens. 10 unit tests; Sepolia smoke run (2 USD₮ → 4.279539 MYRT) accepted.

### Added — FX402 launch
- npm package `sera-x402-fx` v0.4.0 (was the private `x402-fx-facilitator` workspace): library exports, `sera-x402-fx-facilitator` CLI, publish workflow on tag `sera-x402-fx-v*` (needs `NPM_TOKEN`).
- `payWithFx(url, init, { wallet, inputToken, approve })`: one-call payer for assistants (402 → quote → approve → sign → retry). Uses the official Sera API per network, not the seller's.
- Payer refuses to sign a quote that does not pay `payTo` at least `amount` of `asset` from the chosen token (`createFxPayment`); optional `approve` hook (`PaymentDeclinedError`).
- "Settlement by Sera.cx" label in `/supported` and settle `extra.fx.settlement`.
- Hosting: Dockerfile, GHCR image workflow, `fx402` compose service, Caddy route `agents.sera.cx/fx402/` (Sepolia by default).
- Docs: Tutorial 07 (`docs/tutorials/fx402.html`), trial disclaimer in READMEs and the tutorial. 50 tests.

### Added — FX402 follow-ups
- `x402-fx-facilitator` v0.3.0: sanctions screening of payer and `payTo` (`fx_address_blocked`; Chainalysis Sanctions Oracle required on mainnet, optional `FX_DENYLIST_FILE`); EIP-6492 signatures rejected as `invalid_fx_evm_undeployed_wallet`; `@x402/core` adapters `FxEvmClientScheme`, `FxEvmServerScheme` (authorization + upfront), `FxEvmFacilitatorScheme`; settle details moved to `extra.fx`; Sera accepting the intent counts as settled (`transaction` = tx hash or `sera:trade:<id>`), no `/fills` lookup or `SERA_API_KEY`. 45 tests.
- `examples/fx402-seller`: paid endpoint priced in the seller's token, plus a buyer script.
- `x402/fx/WALLETS.md`: wallet support matrix and a Privy policy for agent payments.
- Spec: when to use `upfront`, sanctions screening, new error codes.

### Changed — FX402 pre-upstream fixes
- `fx` spec: payment size and cost rules (venue minimum, gas share limit, cost shown before signing), venue model (venues are `assetTransferMethod`s; who can execute settlement must be stated; `sera-intent` is Sera-executor-only), scheme-wide error codes.
- `x402-fx-facilitator` v0.2.0: verify rejects inputs below Sera's `min_trade_amount_raw`; `/fx/quote` returns `cost` and refuses gas > 10%; `/fx/quote` per-IP rate limit + optional bearer; settle results persist in SQLite (`FX_STATE_DB`, required on mainnet). 36 tests.

### Added — x402 `fx` scheme (Sera FX402) + facilitator
- `x402/fx/scheme_fx.md`, `x402/fx/scheme_fx_evm.md`: new x402 scheme `fx` in upstream template format. Payer pays in any token; `payTo` receives at least `amount` of `asset` atomically, or nothing moves. EVM method `sera-intent` settles via `SeraSOR.executeIntent`.
- `x402-fx-facilitator/` (v0.1.0): keyless x402 v2 facilitator (`/supported`, `/verify`, `/settle`) plus `/fx/quote` exact-output quoter and a payer helper (`createFxPayment`). Sepolia by default; mainnet needs `FX_MAINNET_ACK=true`.
- `x402/fx/UPSTREAM.md`: discussion + PR text for coinbase/x402 (not submitted).

### Changed — docs + defaults reconciled to current surface
- Gateway docs (`agents-gateway/README.md`, `package.json`, `.env.example`, `DEPLOY.md`, `integrations/standard-mcp-hosts`) now describe the **17** keyless MCP tools (4 core + 13 analytics), not 4.
- Dockerfile / local-run docs pin `sera-mcp` at **v0.8.3**.
- Stale “32 tools” copy updated to **55** (`ARCHITECTURE.md`, agent system prompts, examples).
- Templates inventory documents all five starters (`market-maker`, `withdraw-cli` included); root README + ARCHITECTURE folder maps list `agents-gateway` and 10 workspaces.
- Removed hardcoded `~/Desktop/...` `sera-mcp` paths — `SERA_MCP_DIST` is required (Hermes skill defaults to `npx -y sera-mcp`).
- `SECURITY.md` aligned with `SECURITY-MODEL.md`: live x402 verify is CDP-facilitator-wired, not a stub; remaining gate is Sepolia E2E + `X402_LIVE_ACK`.
- `CONTRIBUTING.md` drops missing `PLAN.md` / `LAUNCH.md` references.

## [0.7.3] — 2026-05-25

### Changed — `templates/market-maker` rewritten as deterministic loop (v0.1.0 → v0.2.0)
- Dropped `@openai/agents` dependency. The maker loop is rule-based — wrapping it in an LLM tool-use harness adds latency and failure modes without value.
- Added `ethers` v6 for client-side EIP-712 Order signing.
- New `lib/` modules:
  - `lib/order-signer.ts` — EIP-712 OrderStruct (`user / expiration / feeBps / recipient / fromToken / toToken / fromAmount / toAmount / initialDepositAmount / uuid`), domain (`name: "Sera", version: "1", chainId, verifyingContract`), `signOrder` + `orderHash` helpers via `ethers.TypedDataEncoder`.
  - `lib/uuid-int.ts` — composite 256-bit `uuid_int` layout (`executor_id[4] | uuid_bits[128] | group_id[112] | leg_id[12]`). `makeOrderId` for standalone orders; `makeVlSibling` for VL batches.
  - `lib/mcp-client.ts` — minimal stdio JSON-RPC client. Spawns `sera-mcp` once, holds the subprocess, exposes `tool(name, args)` over MCP `tools/call`. No SDK wrapper.
  - `lib/loop.ts` — single-tick cancel → mid → drift-gate → sign+place. Spend-direction semantics for fromToken/toToken (bid spends quote / ask spends base). DRY-RUN logs order hash without submitting.
- `agent.ts` — refuses to start without `SIGNER_PRIVATE_KEY`. Refuses non-Sepolia networks unless `MM_MAINNET_ACK=true` is set explicitly. Boots sera-mcp, runs `sera.doctor` for boot sanity (chain_id match, contracts present, tokens loaded), looks up market via `sera.get_markets`, runs loop with SIGINT cancel-on-exit.
- `package.json` — added `dry-run` script (`MM_DRY_RUN=true tsx agent.ts`).
- `tsconfig.json` — include `lib/**/*.ts`.

### Verified
- `npm run typecheck` clean on `templates/market-maker`.
- DRY-RUN smoke-tested on mainnet EURC/USDC (previous session).
- Compatible with `sera-mcp` v0.8.3 testnet endpoint correction (`api-testnet.sera.cx`).

## [0.7.2] — 2026-05-24

### Added — test coverage across x402-service + webhook-agent (0 → 73 tests)

**x402-service (52 tests across 4 files):**
- `test/state.test.ts` (15 tests) — atomic CAS for every state transition (the load-bearing mitigation for Attack II from arXiv:2605.11781), idempotent replay, `listFailedRefundable` for operator queue, `gcExpired` keeps `failed_refundable` + `delivered` entries.
- `test/env.test.ts` (11 tests) — boot gates: defaults, demo-on-public refusal, live-mode required-env enforcement (X402_FACILITATOR_URL / CDP_API_KEY_ID / VAULT_ADDRESS / LIVE_ACK / CONFIRMATION_DEPTH ≥ 3), invalid mode rejection.
- `test/facilitator.test.ts` (10 tests) — CDP `/verify` + `/settle` request shape (URL, headers, body), success/failure path handling, network errors, trailing-slash normalization.
- `test/payment.test.ts` (16 tests) — verify/settle/execute orchestration with mocked facilitator + mocked MCP, demo short-circuit paths, MCP `isError` handling, MCP subprocess crash handling, state transition helpers including atomic two-concurrent-CAS test.

**webhook-agent (21 tests):**
- `test/hmac.test.ts` — HMAC verification across Stripe / GitHub / generic providers with replay protection. Tests valid signatures, missing/malformed headers, stale timestamps, wrong signatures, missing secret, nonce replay rejection. Bonus: `makeNonceStore` LRU GC behavior.
- Refactored `verifyHmac` + `rememberNonce` out of `server.ts` into testable `hmac.ts` module with injected dependencies (`HmacConfig` carries `nonceStore` + optional `now` test seam).

### Added — vitest scaffolding
- x402-service: vitest devDep + test script + vitest.config.ts.
- webhook-agent: vitest devDep + test script + vitest.config.ts.
- Root `npm run test` (`--workspaces --if-present`) now picks up both — workspace-wide test runs go from 0 → 73 tests.

### Notes
- All 73 tests pass in <500ms.
- No production behavior change. One refactor (HMAC extraction) for testability; behavior identical.

## [0.7.1] — 2026-05-24

### Fixed — docs out of sync with shipped reality (sera-agents v0.6.0+)
Public-repo credibility issue caught by audit pass: docs were saying "planned" / "stub" / "not built" for things that landed in v0.6.0. Reconciled across:

- **`README.md`**: Status table x402 row no longer says "Experimental — `verifyPayment` is intentional scaffold". Now says "Wired, not yet production-verified" with the actual v0.6.0 surface (CDP facilitator integration, atomic CAS, Cache-Control, k≥3 gate, operator ack). Roadmap entry rewritten from "replace verifyPayment stub" to "Base Sepolia E2E verification" — that's the actual remaining work.
- **`ARCHITECTURE.md`**: Path D section now documents the modular split (env / state / facilitator / sera-client / payment / server), the CAS-gated state machine diagram, atomic idempotency mitigation per arXiv:2605.11781, manual-refund queue + `/admin/refundables`, persistence shape. No longer says "live verification not yet implemented".
- **`x402-service/README.md`**: complete rewrite. Status banner at top reflects v0.3.0 state (live wired, not yet mainnet-verified). Live-mode run-instructions list all 5 required env vars with explanations. Threat-model coverage matrix. "Remaining gate before mainnet flip" section. "What's not built yet" trimmed to the actually-unbuilt: automated facilitator settlement-reversal, OAuth on /admin/refundables, multi-instance horizontal scale.

### Notes
- No code changes. This is purely a docs reconciliation release — the gap between "what shipped in v0.6.0" and "what the public docs claimed" was its own credibility risk.

## [0.7.0] — 2026-05-24

### Added — two new templates demonstrating the v0.6.0+ sera-mcp surface
- **`templates/market-maker/`** — two-sided spread market-making bot. Cancel-before-place loop, multi-source mid pricing, env-driven knobs (`MM_PAIR`, `MM_NOTIONAL`, `MM_SPREAD_BPS`, `MM_DRIFT_BPS`, `MM_POLL_SECONDS`, `MM_EXPIRATION_SECONDS`). Uses the maker tools (`sera.multi_source_mid`, `sera.cancel_all_orders`, `sera.place_order`). Includes a 10-item "Production checklist before deploying" — wallet isolation, dry-run first deploy, kill-switch, cancel cooldown handling, restart safety, observability.
- **`templates/withdraw-cli/`** — terminal walkthrough of Sera's 4-step dual-sig instant-withdrawal flow. Demonstrates `sera.withdraw_request` → (local sign) → `sera.withdraw_build` → (local sign) → `sera.withdraw_send`. Generates fresh `uuid` per run, echoes the recipient prominently before any signing step, prints the EIP-712 typed-data shape your wallet must sign.

Each template ships: `package.json`, `tsconfig.json`, `.env.example`, `README.md` (with status banner + production checklist), `agent.ts`.

### Updated
- Root workspace `package.json` includes the two new templates.

### Notes
- Both templates intentionally stop short of full execution (the wallet-side signing step needs ethers/viem and is left to the integrator). The README of each documents the production wiring path.
- Templates are labeled "Demo / starter" in their READMEs and require explicit operator action to wire real signing.

## [0.6.0] — 2026-05-24

### x402-service v0.3.0 — live mode wired

**Modular split** (audit recommendation): `server.ts` broken into 5 focused modules + a slim HTTP layer:
- `env.ts` — boot config + safety gates (refuses live without all required envs + `X402_LIVE_ACK=true` + `X402_CONFIRMATION_DEPTH ≥ 3`).
- `state.ts` — payment state machine (`pending → verified → executing → delivered | failed_refundable`) with SQLite persistence + atomic `cas(payment_id, expected, next, extra)` for every transition.
- `facilitator.ts` — Coinbase CDP facilitator client (`/verify` + `/settle`).
- `sera-client.ts` — sera-mcp stdio JSON-RPC client (long-lived subprocess).
- `payment.ts` — verify/settle/execute orchestration tying it all together.
- `server.ts` — HTTP routes + Hono + boot only (~430 lines, was 724).

**Live mode now actually wires the facilitator** (per arXiv:2605.11781 hardening checklist):
- `verifyPayment` calls `POST {X402_FACILITATOR_URL}/verify` with EIP-3009 paymentHeader + paymentRequirements.
- `settlePayment` calls `POST /settle` after the verify CAS succeeds. Two-phase flow.
- Atomic idempotency: every state transition is CAS-gated; replays return cached `delivered_payload`, never re-settle, never re-execute. Mitigates Attack II (replay/idempotency).
- `Cache-Control: no-store, no-cache, private` + `Pragma: no-cache` on every `/x402/*` route. Mitigates Attack III (CDN cache leak).
- `X402_CONFIRMATION_DEPTH ≥ 3` enforced at boot. Mitigates Attack I-A (revert-grant).
- Facilitator calls bound caller identity via `Bearer {api_key_id}:{api_secret}`. Mitigates Attack I-B (settlement preemption).
- Settle response (`tx_hash` + `networkId`) persisted alongside payment state for audit.

**Refund policy: manual queue (default).** Failed-after-settle payments transition to `failed_refundable`; operators query `GET /admin/refundables` (auth: `Bearer ${X402_ADMIN_TOKEN}`). Automated refund via facilitator settlement-reversal is on the roadmap pending CDP-side support.

**Live mode boot gates** — refuses to start without ALL of:
- `X402_FACILITATOR_URL`, `X402_CDP_API_KEY_ID`, `X402_CDP_API_KEY_SECRET`, `X402_VAULT_ADDRESS`
- `X402_LIVE_ACK=true` (operator acknowledges live wiring is NOT YET production-tested against Coinbase mainnet; complete Base Sepolia E2E first)
- `X402_CONFIRMATION_DEPTH ≥ 3`

Demo mode unchanged — boots on `127.0.0.1` by default, short-circuits verify+settle, returns `demo:true` + `tx_hash:null` + `X-Sera-Demo-Mode` header so consumers can't confuse it with real settlement.

### Updated
- `SECURITY-MODEL.md`: x402 attack-surface coverage matrix now reflects v0.6.0 mitigations (all four applicable attacks have status: Mitigated). "Hardening status" section shows 5 of 6 items code-complete; the remaining gate is operator-driven Base Sepolia E2E.

### Notes
- Live mode wiring is in place but NOT yet production-verified against Coinbase mainnet. Per SECURITY-MODEL.md, complete Base Sepolia E2E before flipping `X402_NETWORK=base`.
- Demo mode safe to run locally as before.

## [0.5.2] — 2026-05-24

### Added
- `.env.example` files at:
  - `sera-agents/.env.example` (shared defaults)
  - `templates/web-chat/.env.example`
  - `templates/webhook-agent/.env.example` (HMAC config + safe-default `SERA_ENABLE_EXECUTION_TOOLS=false`)
  - `x402-service/.env.example` (demo vs live mode + Sera execution wiring)

Public-repo polish: every install starts with "what env vars do I set?". These files document the safe-copyable defaults inline.

## [0.5.1] — 2026-05-24

### Fixed
- **CI now uses `npm ci`** (lockfile-reproducible) instead of `npm install` (which mutates the lockfile). Previous CI could pass on a PR that would fail after merge if any sub-dep version float was triggered by `install` rewrites.

### Added
- Root `npm run build` (`--workspaces --if-present`) and `npm run test` (`--workspaces --if-present`) scripts.
- Root `npm run ci` aggregator: `npm ci && typecheck && build && test && audit` — one command for the full quality gate locally.
- CI workflow now runs `npm test` step (no-op until packages add test scripts in v0.6.0).

## [0.5.0] — 2026-05-24

### Added
- `ARCHITECTURE.md` — repo layout, workspace structure, per-path framing, x402 state machine, dependency contract with `sera-mcp`.
- `SECURITY-MODEL.md` — per-package threat model framing, x402 attack surface (mapped against arXiv:2605.11781 "Five Attacks on x402"), template hardening expectations, hardening checklist for x402 live mode.
- `CHANGELOG.md` (this file).
- Root `package.json` with `npm` workspaces declaring all 7 packages (`sera-agent`, `x402-service`, `templates/*`, `examples/*`).
- Root `tsconfig.base.json` — shared TS config extended by each package's `tsconfig.json`.
- Per-package `tsconfig.json` + `typecheck` script + `audit` script in all 7 packages.
- Root `npm run typecheck`, `npm run audit`, `npm run check` for workspace-wide quality gates.
- README **Status** section with Stable / Demo / Experimental / Planned labels.
- README **Development** section with workspace commands.

### Changed
- CI workflow rewritten: now runs `npm run typecheck` (was missing entirely — only `npm audit` ran), then audit + gitleaks + CodeQL. Single workspace install instead of per-package matrix.
- Root `overrides` block forces `qs ^6.15.2` and `ws ^8.21.0` across the dependency tree.
- README positioning paragraph at top — explicit "Templates, examples, docs, and x402 integrations built on top of [`sera-mcp`](https://github.com/sera-cx/sera-mcp)".
- README references `sera-mcp` via GitHub URL instead of local Desktop path.

### Fixed
- Audit: 0 vulnerabilities across all workspaces (was 1 moderate `qs` per package).
- Path A install snippet now `git clone`s `sera-mcp` instead of referencing local `~/Desktop` path.

### Notes
- Folder reorg (move x402-service into `services/`, site into `site/`) deferred — would break GitHub Pages deploy without coordinated `CNAME` + Pages config changes.
- `x402-service` live mode remains intentional scaffold. See `SECURITY-MODEL.md` for the hardening checklist required before flipping to production.

## [0.4.0] — 2026-05-13/17

- Full `/docs` section with tutorials (AI agent, cross-border payment widget, FX trading dashboard, prediction market, treasury rebalancer, x402 paid API).
- Architecture, concepts, recipes pages.
- API reference page.
- Branding pass: logo, favicons, OG image, sitemap.
- DNS to Cloudflare; live at agents.sera.cx.

## [0.3.0]

- 12-card "Build with Sera" carousel on landing page.
- 6 tutorial templates.
- Integration guides for OpenClaw, Hermes, NanoClaw, standard MCP hosts.

## [0.2.0]

- First public-facing release. Landing page, MCP integration guides, three templates, x402-service demo.

## [0.1.0]

- Initial commit. Templates + examples.
