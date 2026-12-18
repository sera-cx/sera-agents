# Sera AI web (ai.sera.cx)

The browser version of Sera, the AI in the Sera app. Sign in with Privy (same
wallet as sera.cx), ask Sera to check, send, request or convert stablecoins,
and approve anything outside your limits on the Approve screen.

- **One assistant, no tabs.** Home is "What do you need done?" with quick starts
  (Pay a bill, Send money, Top up, Cash out, Subscribe, Buy) and ready-made
  tasks from the Sera apps (Gaji, Kedai Pay, Pulang, Kongsi, Invoice). Anyone can
  look around; sign-in opens when they send their first request.
- **Tasks.** Each request is its own chat, listed in the sidebar as Needs you /
  In progress / Done (saved in the browser per user). Replies stream from
  `/api/chat`, which calls `claude-opus-5-5` with the MCP connector pointed at
  `mcp.sera.cx/mcp` using the user's Privy token. Tool results become cards:
  Needs your OK (approve), Going out soon (10-minute cancel), pay/request links.
- **Your money** (`/wallet`, from the balance at the top of the sidebar):
  balances grouped by currency and recent activity.
- **Approve** (`/approve/:id`): conversions to someone (`send` with
  `receive_as`) are quoted, checked (recipient, taker, max input), signed
  (Sera Intent + permit) and submitted here. Saving or removing a contact and
  schedules are approved here. Same-coin sends (need ETH gas) and rate orders
  are finished on fx.sera.cx.

It needs the `/app/*` API in `sera-account-mcp` (same PR).

## Run locally

```sh
cd sera-ai-web
npm ci
cp .env.example .env.local   # fill in the values
npm run dev                  # http://localhost:3100
npm run typecheck && npm test && npm run build
```

Add `http://localhost:3100` to the Privy client's allowed origins for local work.

## Deploy

### Docker compose (agents.sera.cx host)

`docker-compose.yml` has an `ai` profile (`ai-web`) and the Caddyfile has an
`ai.sera.cx` site with a per-IP brake on `/api/chat`.

```sh
docker compose --profile account --profile ai up -d --build
curl -fsS https://ai.sera.cx/api/health
```

`.env` values it reads: `ANTHROPIC_API_KEY`, `PRIVY_APP_ID`,
`AI_PRIVY_CLIENT_ID`, optional `SERA_AI_NETWORK` (default `sepolia`),
`AI_RPC_URL`, `CHAT_TURNS_PER_10_MIN`.

### Vercel

Root directory `sera-ai-web`, framework Next.js. Set the variables from
`.env.example`. Add `https://ai.sera.cx` to `SERA_APP_ORIGINS` on mcp.sera.cx
and point the domain at Vercel.

## Steps only a person can do

1. **DNS**: `ai.sera.cx` (and `mcp.sera.cx`, if not done) to the host's IP.
2. **Privy**: in the sera.cx Privy app, add a client (or allowed origin) for
   `https://ai.sera.cx`; put its id in `AI_PRIVY_CLIENT_ID`. For testing, use a
   separate Privy test app so dev.sera.cx and monetapay aren't touched.
3. **Anthropic**: an API key from the Anthropic Console in `ANTHROPIC_API_KEY`.
   Set a spend limit on it.
4. **mcp.sera.cx secrets** (`PRIVY_APP_SECRET`, `MCP_SIGNING_KEY`,
   `ACCOUNT_DB_PASSWORD`) as in DEPLOY.md, and **match the network**: for a
   Sepolia launch set `SERA_API_URL=https://api-testnet.sera.cx/api/v1` on
   account-mcp, because ai-web defaults to Sepolia.
5. Start the profiles and check `/api/health`, then sign in and ask "What's in
   my wallet?".

## Limits (v1)

- Activity reads the last ~7 days from the public RPC (it caps log queries).
  Set `AI_RPC_URL` to a dedicated RPC for longer history.
- No USD value across currencies yet (no FX source in the browser); each
  currency shows its own total.
- AI payments (allowances) are not built yet, so every payment asks to be
  approved.
