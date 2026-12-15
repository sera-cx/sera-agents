# Sera starter apps

Small, open-source apps built on Sera for the **Explore** tab of the Sera app. Fork one, change it, ship it on your own subdomain.

| App        | What it does                                                              | Folder                                                  | Assistant setup tool       |
| ---------- | ------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------- |
| **Gaji**   | Payroll for small teams: each person paid in their own currency on payday | [`payroll/`](payroll)                                   | `gaji_create_payroll_plan` |
| **Kongsi** | Split a bill; everyone pays their share in any stablecoin                 | [`split-bills/`](split-bills)                           | `kongsi_create_split_bill` |
| **Pulang** | Send money home in your family's currency                                 | [`send-home/`](send-home)                               | `pulang_prepare_send`      |
| **Invois** | Invoices anyone can pay from any stablecoin                               | [`invoices/`](invoices)                                 | `invois_create_invoice`    |
| Kedai Pay  | Shop checkout, payment links and QR (already open source)                 | [sera-cx/sera-pay](https://github.com/sera-cx/sera-pay) |                            |

[`catalog.json`](catalog.json) is the Explore listing for all of them.

![Gaji, Kongsi, Pulang and Invois on live Sepolia quotes](docs/screens.png)

## Rules every app follows

- **Money moves only through Sera.** Cross-currency payments are a Sera Swap Intent with `recipient` set to the payee: the payer signs once (EIP-712) and Sera settles straight to the payee. Same-token payments are a plain ERC-20 transfer from the payer's wallet.
- **No custody.** No app holds funds, keys or a server-side balance. Every payment is signed by the user in their own wallet, and the app checks the quote (taker, recipient, tokens, minimum output) before asking for a signature.
- **No backend needed.** Bills, invoices and plans travel in the link's `#fragment`, which browsers never send to a server. "Paid" status is read from on-chain transfers through a public RPC.
- **Sepolia by default.** Set `NEXT_PUBLIC_SERA_NETWORK=mainnet` to switch.

## Wallet: three modes, no code changes

| Mode            | When                                                                                                                                         | Connect step                                                     |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| In the Sera app | The app's web view injects an EIP-1193 provider (`window.ethereum.isSera`, or sets `window.__SERA_HOST__`, or opens the URL with `?embed=1`) | None. The user's Sera wallet is already connected                |
| Browser         | `NEXT_PUBLIC_PRIVY_APP_ID` is set                                                                                                            | Sera sign-in (Privy, same app as the Sera wallet)                |
| Demo            | Neither, or `?demo=1`                                                                                                                        | None. Real Sera quotes for a sample wallet; signing is simulated |

## Run one

```bash
cd apps
npm install
npm run dev:payroll        # or dev:split, dev:send-home, dev:invoices
```

Each app builds to static files (`npm run build -w payroll` → `payroll/out/`) that deploy to their own subdomain (proposed: `gaji.sera.cx`, `kongsi.sera.cx`, `pulang.sera.cx`, `invois.sera.cx`; not deployed yet).

## How the in-app assistant sets an app up

[`mcp/`](mcp) is an MCP server with one setup tool per app. The assistant turns "pay my 3 staff on the 25th" into `gaji_create_payroll_plan`, which returns a link. The link opens Gaji on a review screen; nothing is paid until the user signs. No tool can move money.

```bash
npm start -w mcp           # stdio MCP server
```

The same `TOOLS` array can be registered on `mcp.sera.cx` so the assistant gets these next to the account tools.

## Build your own

Start from [`kit/`](kit):

- `pay(network, signer, request)` runs quote → permit (if Sera asks) → sign Intent → submit.
- `quoteForOutput` finds the input that delivers an exact amount to the payee (Sera quotes are exact-input today).
- `<SeraProvider>`, `useSera()` and `<PayPanel>` give you the wallet modes and the whole pay-with-any-stablecoin UI.
- `planLink` / `readHashState` share state in a link.

## Known limits

- Sera has no recurring payments, so Gaji's payday is a reminder (calendar file) and the employer runs payroll with one signature per person. Unattended payday runs need the Sera app's allowance backend.
- Sepolia liquidity is thin: today only USDC, USDT and MYRT quote. Other corridors show "no liquidity" until Sera adds it.
- Sera charges a flat network fee per swap (about $1 on Sepolia), which matters for small bill shares.
- Cash-out to a bank account needs a licensed off-ramp partner and is out of scope here.
