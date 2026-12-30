# sera-account-mcp

The signed-in MCP for **mcp.sera.cx**. Any MCP client (Claude, ChatGPT, Cursor, the Sera app's own
assistant) gets the Sera assistant's tools for the user's own wallet.

agents.sera.cx/mcp stays the keyless, public tier for developers. This tier needs sign-in.

## How it stays safe

- **It holds no key that can move money outside the user's allowance.** Tools never sign. Released
  tier 1 payments are signed by Sera's Privy signer, and the user's Privy policy only allows their
  saved recipients, under the cap, until the allowance expires. See `../sera-guardian`.
- **Every money tool goes through the Guardian.** Inside the allowance, a payment is queued with a
  10-minute cancel window. Anything else becomes a pending action that the user approves in the
  Sera app with a passkey.
- **Directory mode.** With `MCP_MODE=directory` only `get_balances`, `get_quote`, `track`, `pay_link`
  `request_payment` and `check_payment_requests` are registered. These are the read and handoff tools that the Claude and
  ChatGPT directories allow. Payments then happen in the Sera app through the link.

## Tools

| Tool                     | Tier             | In directory mode |
| ------------------------ | ---------------- | ----------------- |
| `get_balances`           | 0                | Yes               |
| `get_quote`              | 0                | Yes               |
| `track`                  | 0                | Yes               |
| `pay_link`               | 0 (link)         | Yes               |
| `request_payment`        | 0 (link)         | Yes               |
| `check_payment_requests` | 0                | Yes               |
| `send`                   | 1, 2 or 3        | No                |
| `cancel_payment`         | -                | No                |
| `manage_contacts`        | 0 list, 3 change | No                |
| `schedule`               | 3                | No                |
| `set_rate`               | 2                | No                |
| `cancel_rate`            | 2                | No                |
| `withdraw_vault`         | 2                | No                |
| `book`                   | not yet          | No                |
| `cash_out`               | not yet          | No                |

## Sign in with Sera

mcp.sera.cx is both the OAuth 2.1 authorization server and the protected resource.

| Endpoint                                  | What it does                                                                                |
| ----------------------------------------- | ------------------------------------------------------------------------------------------- |
| `/.well-known/oauth-protected-resource`   | Points MCP clients at the issuer                                                            |
| `/.well-known/oauth-authorization-server` | Issuer metadata                                                                             |
| `/.well-known/jwks.json`                  | Public key for access tokens                                                                |
| `POST /register`                          | Dynamic client registration (public clients; https or loopback redirect URIs)               |
| `GET /authorize`                          | Checks client, redirect URI, PKCE S256 and resource, then sends the browser to the Sera app |
| `GET /authorize/request/:id`              | What the consent screen shows (CORS: the Sera app only)                                     |
| `POST /authorize/decision`                | The user's choice, with their **Privy** token (never a token this server issued)            |
| `POST /token`                             | Code + PKCE verifier → 1-hour ES256 access token and a rotating refresh token               |
| `POST /revoke`                            | Revoke a refresh token                                                                      |

The login and consent screen is `/connect` in the Sera app (sera-cx/sera-fx-app). The app already
signs people in with Privy on an origin Privy trusts, so this service needs no Privy front-end code.

Scopes: `sera.read` (balances, quotes, history, links) and `sera.pay` (payment tools). The Sera
app's own assistant can also call /mcp directly with the user's Privy token, which gets both.

Refresh tokens rotate on every use. If an old one is used again, every session for that app and
user ends.

Users who signed in with an external wallet (MetaMask, Coinbase) can read and approve in the app,
but cannot have an allowance, because Sera's signer cannot sign for their wallet.

Sanctions, KYT and KYA screening are not repeated here. Sera runs them on every transaction.

## "Pay me" links

`request_payment` asks MonetaPay (monetapay.to) for an invoice link. MonetaPay opens a small account
for the user behind the scenes and the money goes straight to their Sera wallet. MonetaPay watches the
blockchain and records the payment, and `check_payment_requests` reads that back. Links are for Sepolia
when `SERA_API_URL` is a testnet address, otherwise for Ethereum.

## Run locally

```bash
export PRIVY_APP_ID=...
export SERA_API_URL=https://api-testnet.sera.cx/api/v1
npm run dev -w sera-account-mcp     # no DATABASE_URL: in-memory PGlite, throwaway signing key
```

## Deploy (mcp.sera.cx)

On the agents.sera.cx host:

1. Point DNS for `mcp.sera.cx` at the host.
2. Add to `.env`:
   - `PRIVY_APP_ID` and `PRIVY_APP_SECRET`.
   - `ACCOUNT_DB_PASSWORD`, a long random string.
   - `MCP_SIGNING_KEY`, an ES256 PKCS8 PEM on one line with `\n` escapes. Generate it with
     `openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 | awk 'NF {printf "%s\\n", $0}'`.
   - Optional: `SERA_API_KEY`/`SERA_API_SECRET`.
   - Optional: `SERA_SIGNER_KEY`, which turns on tier 1 payments.
   - Optional: `MONETAPAY_KEY`, which turns on "pay me" links. Make one with `openssl rand -hex 32`
     and set the same value as `SERA_PARTNER_KEY` on monetapay.to. Until both are set,
     `request_payment` says links are not switched on.
3. Run `git pull && docker compose --profile account up -d --build account-mcp account-db && docker compose up -d caddy`.

The service and its Postgres only start with `--profile account`, so the existing
`docker compose up -d` on that host is unchanged.

Also deploy sera-fx-app with the `/connect` page, and check that `https://fx.sera.cx` is in the
Privy app's allowed origins (it already is for the app).

## Still to do

- The Sera app's `/approve/:id` screen for pending actions, and the screen to set an allowance.
- `SERA_SIGNER_KEY` in a KMS, used only by the executor process.
