# Sera for Agents

**Templates, examples, docs, and x402 integrations built on top of [`sera-mcp`](https://github.com/sera-cx/sera-mcp).**

**Live site: [agents.sera.cx](https://agents.sera.cx)** · **Core MCP: [sera-cx/sera-mcp](https://github.com/sera-cx/sera-mcp)**

**Who this is for:** developers integrating Sera into an existing agent product, picking up a template to ship fast, or self-hosting an x402 service for agent-to-agent FX delivery.

Multi-currency settlement infrastructure for AI agents. Your agent holds an account on the Sera appchain, not a wallet on a chain: it quotes, converts and settles across 40 stablecoins and 22 fiat currencies — USD, SGD, MYR, JPY, EUR, GBP, BRL, MXN, IDR, and more — with instant finality, fees taken in the stablecoin being swapped, and a signed receipt for every settlement. Reached through an open Model Context Protocol server, six starter templates, a complete bundled agent, and x402 over HTTP.

Agents never see a chain ID, an RPC or a gas price. Owners authorise agent keys with a **mandate** — a notional cap in the owner's home currency, a pair allowlist, a destination allowlist, an expiry — and the chain enforces it, not the client.

For deeper reading, see [`ARCHITECTURE.md`](ARCHITECTURE.md), [`SECURITY-MODEL.md`](SECURITY-MODEL.md), and [`CHANGELOG.md`](CHANGELOG.md). The appchain tool surface is specified in [`MCP-V2-SPEC.md`](MCP-V2-SPEC.md).

## Four paths

| Path | For | Artifact |
|---|---|---|
| **A — Install** | Already have an agent stack (Claude, ChatGPT, Cursor, OpenAI Agents SDK, etc.) | [`sera-mcp`](https://github.com/sera-cx/sera-mcp) (the MCP) |
| **B — Build** | Engineering a new agent product | `templates/{chat-cli, discord-agent, web-chat, webhook-agent, slack-agent, market-maker, withdraw-cli}` |
| **C — Run** | Want it ready out of the box | `sera-agent/` (interactive CLI) |
| **D — x402** | Agent speaks x402 HTTP | Managed facilitator on `agents.sera.cx`, or `x402-service/` self-hosted |

Paths A–C are available through their listed artifacts. For Path D, Sera acts as the x402 facilitator on the appchain, so the managed endpoint needs nothing deployed; `x402-service/` remains for operators who want to hold their own key, and self-hosted live mode requires appchain-testnet E2E verification plus explicit operator approval. See [`x402-service/README.md`](x402-service/README.md) and [`SECURITY-MODEL.md`](SECURITY-MODEL.md).

> **Rollout status.** The managed `agents.sera.cx/x402/*` routes and the appchain tool groups (`create_account`, `set_mandate`, `get_receipt`, `verify_receipt`, `request_forced_withdrawal`, …) are MCP `v2` — specified in [`MCP-V2-SPEC.md`](MCP-V2-SPEC.md). `v1` targets mainnet as it works today and existing installs keep working untouched. `x402-service`'s own live mode still carries the Coinbase CDP / Base Sepolia wiring described in [`SECURITY-MODEL.md`](SECURITY-MODEL.md) until that retarget lands, and the `testnet` run mode the site describes (`npm run testnet` / `X402_MODE=testnet`) is not implemented yet — today the service offers `demo` and `live`.

## Repository contents

```
sera-agents/
├── README.md                     This file.
├── index.html                    Landing page (single file, host anywhere static).
│
├── agents-gateway/               Public HTTP + MCP gateway for agents.sera.cx (17 keyless tools).
│
├── sera-agent/                   PATH C — bundled CLI.
│   ├── agent.ts
│   ├── package.json
│   └── README.md
│
├── templates/                    PATH B — copy-and-customize starters.
│   ├── README.md
│   ├── chat-cli/                 Terminal REPL.
│   ├── web-chat/                 Express + browser chat UI.
│   ├── webhook-agent/            HTTP endpoint that triggers an agent task.
│   ├── slack-agent/              Slack bot worker (Bolt, Socket/HTTP).
│   ├── discord-agent/            Discord bot AI Agent.
│   ├── market-maker/             Deterministic two-sided spread bot.
│   └── withdraw-cli/             Dual-sig instant-withdrawal walkthrough.
│
├── x402-service/                 PATH D — protocol-level service.
│   ├── server.ts                 Hono server. Implements 402 → pay → 200.
│   ├── package.json
│   └── README.md
│
├── x402-fx-facilitator/          x402 `fx` scheme (Sera FX402): pay in any stablecoin,
│                                 seller gets an exact amount of its token. Spec in x402/fx/.
│
├── wdk-protocol-swap-sera-evm/   Swap module for Tether's WDK: stablecoin FX on Sera
│                                 (USD₮ → MYRT, XSGD, EURC…), gasless for permit tokens.
│
├── integrations/                 Per-host integration configs + READMEs.
│   ├── openclaw/                 Sera in OpenClaw (3 paths: MCP, clawhub, plugin).
│   ├── hermes/                   Sera in Hermes (native MCP + skill wrapper).
│   ├── nanoclaw/                 Sera in NanoClaw (.mcp.json).
│   └── standard-mcp-hosts/       Claude Code, Desktop, ChatGPT, Cursor, Cline, etc.
│
├── skills/                       Portable Agent Skills for coding agents.
│   └── sera-protocol/            Sera Protocol knowledge and safe-integration workflow.
│
├── examples/                     Reference flows (programmatic, single-task agents).
│   ├── invoice-payer/
│   └── treasury-rebalancer/
│
└── x402/sera-x402.md             Original design notes for the x402 endpoint.
```

Plus repo-root files: `LICENSE` (MIT), `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `.github/` (issue + PR templates).

The MCP server itself lives in a separate repo: [sera-cx/sera-mcp](https://github.com/sera-cx/sera-mcp) — distributed independently. v0.8.3, 55 tools.

## Path A — install the MCP

[![Add to Cursor](https://img.shields.io/badge/Add_to-Cursor-000?style=flat-square&logo=cursor)](cursor://anysphere.cursor-deeplink/mcp/install?name=sera&config=eyJ1cmwiOiJodHRwczovL2FnZW50cy5zZXJhLmN4L21jcCJ9)
[![Install in VS Code](https://img.shields.io/badge/VS_Code-Install-0098FF?style=flat-square&logo=visualstudiocode&logoColor=white)](vscode:mcp/install?%7B%22name%22%3A%22sera%22%2C%22url%22%3A%22https%3A//agents.sera.cx/mcp%22%7D)

**Fastest — remote, keyless (17 tools: quote/settle-intent, rates, corridors, deal-scanning + analytics).** No install:

```bash
claude mcp add --transport http sera https://agents.sera.cx/mcp
```

**Full server — local stdio (~55 tools incl. treasury, orders, execution; your own signer/key):**

```bash
git clone https://github.com/sera-cx/sera-mcp
cd sera-mcp
npm install && npm run build

claude mcp add sera --scope user \
  --env SERA_NETWORK=mainnet \
  --env POLICY_PRESET=standard \
  -- node $(pwd)/dist/index.js
```

Verify in any agent session: `Call sera.doctor`. For other hosts and agent frameworks see [`integrations/frameworks.md`](integrations/frameworks.md) and [`DISTRIBUTION.md`](DISTRIBUTION.md).

## Sera Protocol Agent Skill

[`skills/sera-protocol/SKILL.md`](skills/sera-protocol/SKILL.md) is the portable,
official Sera Protocol skill for AI coding agents. It covers safe discovery,
quoting, settlement-intent, MCP, and self-hosted x402 workflows without embedding
credentials or treating a live payment action as implicit. Its `references/`
directory includes the detailed API, contracts, MCP, Sera Agents, SeraPay, and
frontend material.

Copy the directory into the user-level skill location for your coding agent. The
following commands assume you are at this repository's root:

### Claude Code

```bash
mkdir -p ~/.claude/skills
cp -R skills/sera-protocol ~/.claude/skills/
```

Restart Claude Code if `~/.claude/skills` did not exist when the session began,
then invoke `/sera-protocol` or ask a Sera-related question.

### Codex

```bash
mkdir -p ~/.codex/skills
cp -R skills/sera-protocol ~/.codex/skills/
```

Start a new Codex session after installing. Codex also provides a Skill installer
for installing directly from this repository once this directory is on `main`.

### GitHub Copilot

```bash
mkdir -p ~/.copilot/skills
cp -R skills/sera-protocol ~/.copilot/skills/
```

For a repository-only installation, use `.github/skills/sera-protocol/` instead.
Copilot can then auto-load the skill or invoke `/sera-protocol`.

### Kiro

```bash
mkdir -p ~/.kiro/skills
cp -R skills/sera-protocol ~/.kiro/skills/
```

Kiro also supports importing this folder from its **Agent Steering & Skills** panel.
For a workspace-only installation, copy it to `.kiro/skills/sera-protocol/`.

The layout follows the open Agent Skills convention, so the same directory can be
shared across compatible tools. See the original implementation walkthrough:
[Sera Protocol Agent SKILL on Zenn](https://zenn.dev/mashharuki/articles/web3_sera_protocol-7).

## Path B — build from a template

```bash
# Pick chat-cli, web-chat, webhook-agent, slack-agent, market-maker, or withdraw-cli
cp -r templates/web-chat ~/my-sera-agent
cd ~/my-sera-agent
npm install
export OPENAI_API_KEY=sk-...
export SERA_MCP_DIST=/path/to/sera-mcp/dist/index.js
npm start
```

Then customize `SYSTEM_PROMPT` in `agent.ts`/`server.ts` to make the agent yours. See [`templates/README.md`](templates/README.md) for what each template is shaped for.

## Path C — run the bundled agent

```bash
cd sera-agent
npm install
export OPENAI_API_KEY=sk-...
npm start
```

Interactive terminal chat. Try:
- "What stablecoins do you support for SGD?"
- "How much USDC to deliver exactly 5,000 MYR?"
- "Run sera.find_deals at 25 bps and rank the results."

## Path D — self-host the x402 service

```bash
cd x402-service
npm install
npm run demo                   # X402_MODE=demo, listens on :8402
```

In another terminal:

```bash
# Initial request → 402 with payment_required
curl -X POST http://localhost:8402/x402/swap \
  -H 'Content-Type: application/json' \
  -d '{"from_currency":"USD","to_currency":"MYR","amount":100,"recipient":"0xVendor"}'

# Retry with X-PAYMENT header → 200 with delivered
curl -X POST http://localhost:8402/x402/swap \
  -H 'Content-Type: application/json' \
  -H 'X-PAYMENT: <PAYMENT_ID>:demo-authorization' \
  -d '{"from_currency":"USD","to_currency":"MYR","amount":100,"recipient":"0xVendor"}'
```

Prefer not to deploy anything? Send the same request to the managed facilitator at `agents.sera.cx` instead, which converts the inflow in-ledger and credits you in your own currency. Self-hosted live mode (`X402_MODE=live`) needs your own deployment, a funded Sera account with an agent key, RPC URL, facilitator integration, completed E2E verification, and explicit operator approval. See [`x402-service/README.md`](x402-service/README.md) and [`SECURITY-MODEL.md`](SECURITY-MODEL.md).

## Reference flows (programmatic, not interactive)

```bash
# Cross-currency invoice payer
cd examples/invoice-payer
npm install
OPENAI_API_KEY=sk-... npm run start -- \
  --owner 0xYou --recipient 0xVendor --amount 5000 --currency MYR

# Treasury rebalancer
cd examples/treasury-rebalancer
npm install
OPENAI_API_KEY=sk-... \
SERA_API_KEY=... SERA_API_SECRET=... \
npm run start -- \
  --wallets 0xA,0xB,0xC \
  --target USD:40,SGD:30,MYR:20,EUR:10
```

## Position

Sera complements single-currency agent rails rather than replacing them. Use any stablecoin as inflow. Use Sera for the FX leg whenever the counterparty needs settlement in a different currency.

| | Single-currency rails | Sera for Agents |
|---|---|---|
| Stablecoins | Typically one | 40 across 22 fiats |
| FX | Not supported | Atomic, smart-routed |
| Recipient settles in | Issuer's currency only | Any supported currency |
| Integration | Hosted SDK / API | Open MCP, four paths above |
| Custody | Centralized | Non-custodial, on-chain settlement |

## Status

Honest read of what's solid vs what's still moving:

| Surface | Status | Notes |
|---|---|---|
| Docs site + gateway ([agents.sera.cx](https://agents.sera.cx)) | **Stable** | Served by Caddy on the VM stack (Cloudflare-fronted): static landing + the agent gateway. See [`DEPLOY.md`](DEPLOY.md). |
| Integration guides (OpenClaw, Hermes, NanoClaw, standard MCP hosts) | **Stable** | Config snippets verified against current host versions |
| Templates (`chat-cli`, `web-chat`, `webhook-agent`, `slack-agent`) | **Demo / starter** | Copy-and-customize; not maintained as products |
| Examples (`invoice-payer`, `treasury-rebalancer`) | **Demo / starter** | Reference flows; not turnkey services |
| `sera-agent/` bundled CLI | **Demo / starter** | Interactive REPL for quick exploration |
| `x402-service/` demo mode | **Experimental** | Self-contained; no facilitator needed; safe to run locally |
| `x402-service/` live mode | **Wired, not yet production-verified** (v0.6.0) | Coinbase CDP facilitator integration shipped (`verifyPayment` + `settlePayment` call `/verify` and `/settle`). Atomic CAS idempotency, `Cache-Control: no-store`, `X402_CONFIRMATION_DEPTH ≥ 3` enforced. Operator-gated behind `X402_LIVE_ACK=true` — boot refuses without it, pending Base Sepolia E2E verification. See [`x402-service/README.md`](x402-service/README.md) + [`SECURITY-MODEL.md`](SECURITY-MODEL.md). |
| `x402-fx-facilitator/` (scheme `fx`, Sera FX402) | **Trial** (v0.4.0, npm `sera-x402-fx`) | Keyless facilitator: `/verify`, `/settle`, `/supported`, `/fx/quote`, `@x402/core` adapters, `payWithFx()` for agents, sanctions screening. Hosted at `agents.sera.cx/fx402/` (Sepolia); mainnet operator-gated. Sepolia E2E passed. Tutorial: [`docs/tutorials/fx402.html`](docs/tutorials/fx402.html). Spec: [`x402/fx/`](x402/fx/scheme_fx.md). |
| `wdk-protocol-swap-sera-evm/` | **Trial** (v0.1.0, not yet on npm) | `SwapProtocol` module for Tether's WDK: quote and swap stablecoins on Sera by signing an intent (no wallet transaction). Exact-input and exact-output, `minAmountOut`, `swapMaxFee` on the gas Sera deducts. Sepolia smoke run passed (USD₮ → MYRT). |
| Streamable HTTP MCP usage in templates | **Available** | `chat-cli`, `web-chat`, and `webhook-agent` select it with `SERA_MCP_URL`; stdio remains the default. |
| `npx create-sera-agent` scaffolder | **Planned** | After more template adoption. |

## Roadmap

- **`x402-service` live mode — Base Sepolia E2E verification.** v0.6.0 wired the Coinbase CDP facilitator integration end-to-end (verify + settle + atomic CAS idempotency + cache-control + k≥3 confirmation gate + manual-refund queue). Operator needs to run one full payment cycle on Base Sepolia, refine `authHeader()` if CDP requires HMAC-SHA256 JWT instead of the current `Bearer ${id}:${secret}` form, then switch `X402_NETWORK=base` for mainnet.
- **`npx create-sera-agent`** — proper scaffolder once enough people use the templates.
- **Push subscriptions** — deal alerts and rate-threshold notifications instead of polling.

## Development

```bash
# install all workspace packages
npm install

# run typecheck across every package
npm run typecheck

# run audit across every package (high+)
npm run audit

# both
npm run check
```

CI runs the same checks on every PR — see [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

## Licence

Sera.cx Settlement Licence 1.2 — see [`LICENSE`](LICENSE).

Source-available, not open source. You may use, change, rebrand, sell and host
this software free of charge, on one condition: where a product built from it
exchanges one stablecoin for another with real value, that exchange settles on
the Sera.cx Protocol. Routers and liquidity tooling above the protocol are fine,
yours or anyone's. Ramps, custody, cards, screening and anything you build
beside it are unrestricted. A commercial licence without the condition is
available on request.
