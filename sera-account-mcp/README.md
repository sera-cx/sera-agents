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
  and `request_payment` are registered. These are the read and handoff tools that the Claude and
  ChatGPT directories allow. Payments then happen in the Sera app through the link.

## Tools

| Tool              | Tier             | In directory mode |
| ----------------- | ---------------- | ----------------- |
| `get_balances`    | 0                | Yes               |
| `get_quote`       | 0                | Yes               |
| `track`           | 0                | Yes               |
| `pay_link`        | 0 (link)         | Yes               |
| `request_payment` | 0 (link)         | Yes               |
| `send`            | 1, 2 or 3        | No                |
| `cancel_payment`  | -                | No                |
| `manage_contacts` | 0 list, 3 change | No                |
| `schedule`        | 3                | No                |
| `set_rate`        | 2                | No                |
| `cancel_rate`     | 2                | No                |
| `withdraw_vault`  | 2                | No                |
| `book`            | not yet          | No                |
| `cash_out`        | not yet          | No                |

## Sign-in

This server is an OAuth protected resource:

- It serves `/.well-known/oauth-protected-resource`.
- It answers 401 with a `WWW-Authenticate` header that points clients there.
- It accepts Privy access tokens for the Sera app: ES256, issuer `privy.io`, audience = app id.

The Sera app's assistant can call it today with the user's Privy token.

**Not built yet: the "Sign in with Sera" authorization server.** Third-party clients need an OAuth
2.1 server at `MCP_AUTH_SERVERS` (default `https://auth.sera.cx`). It needs dynamic client
registration and PKCE. Its login page uses Privy, and it issues tokens this server accepts. That is
the next piece before listing in any directory.

## Run locally

```bash
export PRIVY_APP_ID=...
export SERA_API_URL=https://api-testnet.sera.cx/api/v1
export DEV_ACCOUNTS_FILE=./dev-accounts.json   # [{ "userId": "did:privy:...", "walletAddress": "0x...", "walletId": "...", "contacts": [{ "label": "Mum", "address": "0x..." }] }]
npm run dev -w sera-account-mcp
```

Set `PRIVY_APP_SECRET` and `SERA_SIGNER_KEY` (the signer key quorum's P-256 key, base64 PKCS8) to
turn on the executor that sends released tier 1 payments.

## Before production

- Postgres store for accounts, contacts, allowances, the ledger and pending actions. `main.ts`
  refuses to start with the in-memory store when `NODE_ENV=production`.
- The authorization server above.
- Sanctions screening in `isFlagged` (the FX402 facilitator's Chainalysis oracle).
- `SERA_SIGNER_KEY` in a KMS, used only by the executor process, not by the MCP front.
- Caddy route for `mcp.sera.cx` → this service, with the same rate limits as agents.sera.cx.
