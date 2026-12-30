# agents.sera.cx — Deploy Guide

End-to-end instructions for standing up the `agents.sera.cx` stack on a single VM. Intended for the person owning the VM + DNS.

The stack is three containers in one Docker Compose project, fronted by Caddy:

```
internet ─► Caddy (80/443, TLS) ─┬─► static     (nginx, landing page + /docs/*)
                                 └─► gateway    (Hono + sera-mcp, the agent endpoints)
```

`docker-compose.yml` and `agents-gateway/deploy/Caddyfile` are the source of truth.

## Deployment scope

`agents.sera.cx` publishes the static site and keyless MCP gateway only. The Compose file has no `x402-service`, and Caddy has no `/x402/*` route; consequently, this host does **not** provide a managed x402 API.

Run the Path D demo locally at `localhost:8402`, or deploy `x402-service/` to infrastructure you operate. Public x402 operations — including deployment topology, Vault and facilitator secrets, payment monitoring, refunds, and production smoke tests — are outside this guide. Live operation also requires the Base Sepolia E2E and explicit operator acknowledgement described in [`x402-service/README.md`](x402-service/README.md) and [`SECURITY-MODEL.md`](SECURITY-MODEL.md).

---

## Prerequisites on the VM

- **Docker Engine** ≥ 24 (`docker --version`) and **Compose v2** (`docker compose version`)
- **Ports 80 + 443** reachable from the internet (Caddy needs both for the Let's Encrypt HTTP-01 challenge; HTTP/3 also uses 443/udp)
- **Outbound HTTPS** to `ghcr.io` (image pull), `acme-v02.api.letsencrypt.org` (TLS), and `api.sera.cx` (gateway upstream)
- A user in the `docker` group (so `docker compose …` doesn't need sudo)

The VM does **not** need Node, sera-mcp, or any build tooling. Everything runs inside the published image.

---

## DNS

Two records on `sera.cx`:

| Type | Name | Value |
|---|---|---|
| `A` (or `CNAME`) | `agents` | the VM's public IP / hostname |
| `TXT` | `_agent` | `v=agent1; endpoint=https://agents.sera.cx/mcp; openapi=https://agents.sera.cx/openapi.json; card=https://agents.sera.cx/.well-known/agent.json` |

The `TXT` record is from [agents-handoff.md §4](../Sera%20v1%20Mainnet/agents-handoff.md) — it lets agent directories and LLM tool registries discover Sera via DNS lookup without crawling.

Verify after propagation:

```bash
dig +short A agents.sera.cx
dig +short TXT _agent.sera.cx
```

---

## First-time setup on the VM

```bash
# 1. Clone the repo
git clone git@github.com:sera-cx/sera-agents.git
cd sera-agents

# 2. Authenticate to GHCR (so docker can pull the published gateway image).
#    Use a Personal Access Token (classic) with the `read:packages` scope.
echo "$GHCR_PAT" | docker login ghcr.io -u <your-github-username> --password-stdin

# 3. Create the .env file (see "Environment" below for the full list).
cat > .env <<'EOF'
SERA_NETWORK=mainnet
# Optional — leave unset to run keyless.
# SERA_API_KEY=…
# SERA_API_SECRET=…
EOF

# 4. Bring the stack up. `--build` is REQUIRED: Caddy is built from
#    agents-gateway/deploy/Dockerfile.caddy (Caddy + caddy-ratelimit plugin, via
#    xcaddy — a ~2-4 min Go build on first boot, needs outbound to github.com and
#    the Go module proxy) and the static container is built locally. The gateway
#    image is pulled from GHCR. Caddy then provisions TLS automatically.
docker compose up -d --build

# 5. Watch the logs until Caddy builds, obtains TLS, and loads the rate_limit
#    directive without error (~1-4 min on first boot):
docker compose logs -f caddy
```

> **If Caddy fails to start on the `rate_limit` / `order` directive** (the plugin
> config is new): fall back to stock Caddy — set the `caddy` service to
> `image: caddy:2-alpine` (remove its `build:` block) in `docker-compose.yml`,
> and delete the top-level `{ order rate_limit … }` block and the `rate_limit { … }`
> block from `agents-gateway/deploy/Caddyfile`. The gateway still returns honest
> `429 + Retry-After` without the proxy-level brake.

When you see `certificate obtained successfully` for `agents.sera.cx`, you're live.

---

## Starter apps store at agents.sera.cx/store

The open-source starter apps in [`apps/`](apps/README.md) (payroll, split bills, send home and nine more) are served by the `apps` container under this host: the store page at `https://agents.sera.cx/store/`, each app at `https://agents.sera.cx/store/<app>/`, and `https://agents.sera.cx/store/catalog.json` for the Sera app's Browser tab. They are static files: no secrets, no keys, no server state. No new DNS record is needed. The container is opt-in through the `apps` compose profile; until it runs, `/store` answers 502 and the rest of agents.sera.cx is unaffected. Caddy gives `/store` its own security headers (the apps need inline scripts, Privy popups and calls to the Sera API); the landing page keeps its strict ones.

Nothing else on agents.sera.cx keeps a sign-in or browser storage, which is why the apps can share its origin. Keep it that way: apps that people or the AI make go on a separate domain, never under sera.cx.

1. Optional, in `.env`: `APPS_PRIVY_APP_ID=<Privy app id>` turns on browser sign-in (without it, a browser visitor gets demo mode with real quotes and no signing; inside the Sera app the wallet is injected either way). `APPS_SERA_NETWORK=sepolia` is the default; set `mainnet` only when the apps should move real funds. The Privy app must list `https://agents.sera.cx` as an allowed origin.
2. On the VM:

   ```bash
   docker compose --profile apps up -d --build apps   # ~3-5 min: builds all 12 apps
   docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
   curl -fsSI https://agents.sera.cx/store/ | head -1          # HTTP/2 200
   curl -fsS https://agents.sera.cx/store/catalog.json | head -c 200
   curl -fsSI https://agents.sera.cx/store/payroll/ | head -1  # HTTP/2 200
   ```

To roll an app change: `docker compose --profile apps up -d --build apps`.

---

## Environment

All env vars are read from `.env` next to `docker-compose.yml`. None are required by Compose itself — the gateway runs keyless by default — but you'll typically set at least `SERA_NETWORK`.

| Var | Default | Notes |
|---|---|---|
| `SERA_NETWORK` | `mainnet` | `mainnet` or `sepolia` |
| `SERA_API_KEY` | _(unset)_ | Optional. Set to opt in to Sera's account-level quota; without it all 17 keyless tools work. |
| `SERA_API_SECRET` | _(unset)_ | Paired with `SERA_API_KEY` |
| `GATEWAY_IMAGE_TAG` | `latest` | Pin to a specific image tag for reproducible rollouts (e.g. `sha-7848d1e…`) |

Edit `.env` then `docker compose up -d` to apply.

---

## Smoke tests

After `docker compose up -d` and TLS provisioning, run these from anywhere with internet:

```bash
# Liveness — gateway up
curl -fsS https://agents.sera.cx/health
# {"status":"ok","mcp_running":true}

# OpenAPI doc — confirms the gateway routes
curl -fsS https://agents.sera.cx/openapi.json | head

# A real upstream call — proves sera-mcp is wired
curl -fsS 'https://agents.sera.cx/rates?pairs=USDC/EURC' | head

# Static landing page still served
curl -fsS https://agents.sera.cx/ | head -5
```

`/x402/swap` is intentionally not a smoke test: it is not served by `agents.sera.cx`.

If any of those fail, see Troubleshooting below.

---

## Rolling updates (push-to-main flow)

Every push to `main` that touches gateway code triggers [`.github/workflows/publish-gateway.yml`](.github/workflows/publish-gateway.yml), which builds and pushes a fresh image to `ghcr.io/sera-cx/sera-agents-gateway` with three tags: `latest`, the 7-char short SHA, and the full SHA.

To roll a new gateway image onto the VM:

```bash
cd /path/to/sera-agents
git pull
docker compose pull gateway   # fetches :latest (or whatever GATEWAY_IMAGE_TAG points at)
docker compose up -d gateway  # replaces only the gateway container; Caddy + static keep running
```

To roll a static-page change:

```bash
git pull
docker compose up -d --build static
```

To roll a Caddyfile change:

```bash
git pull
docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
```

(No restart needed for Caddy reloads.)

### Optional — automate with a cron or systemd timer

If you want auto-rollout on every push to main, drop this into root's crontab on the VM:

```cron
*/5 * * * * cd /path/to/sera-agents && git pull --ff-only && docker compose pull gateway && docker compose up -d gateway >/dev/null 2>&1
```

Or wire a GitHub Action that SSHes to the VM and runs the same three commands after `publish-gateway.yml` succeeds — both work; the cron version has zero secrets to manage.

---

## Per-IP rate limit at Caddy (now built in)

As of the deploy-hardening change, the proxy-level per-IP rate limit is **on by
default** — you don't need to do anything to enable it:

- `docker-compose.yml` builds the `caddy` service from
  [`agents-gateway/deploy/Dockerfile.caddy`](agents-gateway/deploy/Dockerfile.caddy)
  (Caddy + the `caddy-ratelimit` plugin, via `xcaddy`).
- `agents-gateway/deploy/Caddyfile` carries an active `rate_limit` block
  (**120 requests/min/IP** across the API surface) plus the required
  `{ order rate_limit before basic_auth }` global directive.

This is defence-in-depth in front of the gateway's own honest `429 + Retry-After`.

**To turn it off** (e.g. if the plugin build is a problem), revert to stock Caddy:
set the `caddy` service to `image: caddy:2-alpine` (drop its `build:` block) and
remove both the `{ order rate_limit … }` and `rate_limit { … }` blocks from the
Caddyfile. The gateway still throttles honestly without it.

> The rate-limit config shipped un-runtime-tested — on first deploy, confirm
> Caddy starts cleanly and that hammering `/rates` past 120/min/IP returns `429`.

---

## Troubleshooting

### `docker compose up` errors before the gateway starts
- `ghcr.io/sera-cx/sera-agents-gateway:latest manifest unknown` → check the [publish workflow runs](https://github.com/sera-cx/sera-agents/actions/workflows/publish-gateway.yml); the image is only pushed when gateway code changes
- `unauthorized` from GHCR → re-run `docker login ghcr.io` with a PAT carrying `read:packages`

### Caddy can't get a TLS cert
- Confirm DNS `A` record points at the VM and ports 80/443 are reachable: `curl -fsS http://agents.sera.cx/health` (HTTP, not HTTPS — this proves Caddy got the request before TLS provisions)
- Check firewall / cloud security group allows inbound `80` and `443`
- Watch `docker compose logs caddy` — Let's Encrypt logs the exact ACME failure

### `/health` returns 200 but `/rates` returns 502
- The gateway is up but sera-mcp subprocess is unhappy. Check `docker compose logs gateway | grep sera-mcp`.
- Most likely: `SERA_NETWORK` is misspelled, or the VM can't reach `api.sera.cx`.

### `429` responses from `/rates` or `/quote`
- That's by design — Sera throttled the upstream and the gateway is passing it through honestly. The response includes a `Retry-After` header. If you set `SERA_API_KEY`, Sera's account-level quota applies; without one, it's a shared IP-level bucket.

### Gateway restarts in a loop
- `docker compose logs gateway` will show the crash. Most common cause: `SERA_MCP_PATH` env var missing — but the image bakes that in at `/opt/sera-mcp/dist/index.js`, so it should only happen if you've overridden the var in `.env`.

---

## Checklist for shipping

- [ ] DNS `A` record points at the VM
- [ ] DNS `TXT` record at `_agent.sera.cx` matches handoff §4
- [ ] Ports 80 + 443 open inbound (and 443/udp for HTTP/3, optional)
- [ ] VM authenticated to GHCR (`docker login` succeeded)
- [ ] `.env` created with at least `SERA_NETWORK=mainnet`
- [ ] `docker compose up -d` ran clean
- [ ] All four smoke tests pass

When all six boxes are checked, agents.sera.cx is live and discoverable.

---

*Questions: partnerships@sera.cx*
