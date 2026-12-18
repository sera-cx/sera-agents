# Contributing to sera-agents

Thanks for taking the time. This is the agent suite around the [Sera MCP](https://github.com/sera-cx/sera-mcp) — landing page, templates, bundled CLI agent, x402 service, integration docs.

## What kind of contributions help

- **Host integrations.** Add a `integrations/<host>/` folder with config + README for a host we don't yet cover.
- **New templates.** Starter scaffolds for shapes we don't ship — Slack bot, Discord bot, scheduled cron worker, browser extension, mobile app backend, anything.
- **Reference flows.** A small runnable agent in `examples/<name>/` that demonstrates a real workflow.
- **x402 service hardening.** Real EIP-3009 verification, facilitator integration, rate limiting, persistent payment-id store.
- **Landing page polish.** Better mobile UX, animations, accessibility improvements.
- **Documentation.** Anything that makes any of the four paths easier to use.

## Project shape

```
sera-agents/
├── index.html              Landing page (single-file static)
├── README.md
├── ARCHITECTURE.md
├── agents-gateway/         Public HTTP + MCP gateway (agents.sera.cx)
├── sera-agent/             Path C — bundled CLI
├── templates/              Path B — starter templates
├── x402-service/           Path D — protocol-level service
├── integrations/           Per-host integration docs + configs
└── examples/               Reference flows (programmatic agents)
```

## Getting set up

```bash
git clone https://github.com/sera-cx/sera-agents
cd sera-agents

# Install all workspace packages (sera-agent, x402-service, templates/*, examples/*)
npm install

# Run format/lint, typecheck, and audit across all packages
npm run check
```

The MCP server is a separate repo. To work end-to-end you'll need it built locally:

```bash
git clone https://github.com/sera-cx/sera-mcp ~/sera-mcp
cd ~/sera-mcp && npm install && npm run build
```

Override the MCP path with `SERA_MCP_DIST` env when running templates/examples that spawn it.

## Pull requests

- Keep PRs focused. One template, one integration, or one bug fix per PR.
- Update the top-level [`integrations/README.md`](integrations/README.md) host table when adding a host.
- Update [`README.md`](README.md) if you add a new top-level folder, and [`ARCHITECTURE.md`](ARCHITECTURE.md) if you add a new top-level concept.
- Run `npm run check` from the repo root to confirm formatting, lint, typecheck, and audit pass before opening the PR.
- Run `npm run format` to apply the repository formatting rules; CI uses `npm run biome:check` and does not rewrite files.

## Design and UI work

The repo ships [Impeccable](https://github.com/pbakaus/impeccable) (Apache-2.0) for Claude Code in `.claude/skills/impeccable`, with its design-check hook in `.claude/settings.json`. Product context is in [`PRODUCT.md`](PRODUCT.md); the visual system, taken from the brand kit at https://sera.cx/brand, is in [`DESIGN.md`](DESIGN.md), with logo files in `brand/`.

- Review a screen: `/impeccable critique sera-ai-web chat screen`
- Technical check: `/impeccable audit apps/payroll`
- Final pass before a PR: `/impeccable polish <target>`
- Without an agent: `npx impeccable detect apps/`

To update the pinned copy: `npx impeccable update` (or copy `.claude/` from a newer upstream tag).

## Adding a host integration

1. Create `integrations/<host-name>/`
2. Add `README.md` that walks through (a) install/build prerequisites, (b) the host's config file shape, (c) how to wire Sera, (d) verify command
3. Add an example config file (e.g. `<host-name>.example.json`) that's literally copy-pasteable
4. Update [`integrations/README.md`](integrations/README.md) host table
5. Optionally add a card to the landing page's Hosts section in `index.html`

## Adding a template

1. Create `templates/<template-name>/`
2. Include: `agent.ts` (or `server.ts`), `package.json`, `README.md`
3. Use the same OpenAI Agents SDK + MCPServerStdio pattern as the existing templates (or document why you chose differently)
4. Add to [`templates/README.md`](templates/README.md) and the Path B section in `index.html`

## License

By contributing, you agree your contributions are licensed under MIT.
