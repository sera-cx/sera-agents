# Sera starter apps

Small, open-source apps built on Sera for the **Browser** tab of the Sera app, served at `https://agents.sera.cx/store/<app>/` (the store page is `https://agents.sera.cx/store/`). Fork one, change it, ship it on your own domain.

| App             | What it does                                                              | Folder                                                  | Assistant setup tool       |
| --------------- | ------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------- |
| **Gaji**        | Payroll for small teams: each person paid in their own currency on payday | [`payroll/`](payroll)                                   | `gaji_create_payroll_plan` |
| **Kongsi**      | Split a bill; everyone pays their share in any stablecoin                 | [`split-bills/`](split-bills)                           | `kongsi_create_split_bill` |
| **Pulang**      | Send money home in your family's currency                                 | [`send-home/`](send-home)                               | `pulang_prepare_send`      |
| **Invoice**     | Invoices anyone can pay from any stablecoin                               | [`invoices/`](invoices)                                 | `invoice_create`           |
| **Minta**       | "Pay me" link or QR; payer uses any stablecoin                            | [`request-money/`](request-money)                       | `minta_create_request`     |
| **Bayar Pukal** | Pay many suppliers at once from a CSV                                     | [`bulk-pay/`](bulk-pay)                                 | `bayar_pukal_prepare`      |
| **Duit Raya**   | Festive gift money with a greeting card                                   | [`gift-money/`](gift-money)                             | `duit_raya_prepare`        |
| **Kutu**        | Rotating savings group                                                    | [`kutu/`](kutu)                                         | `kutu_create_group`        |
| **Tabung**      | Savings goals in the currency you'll spend                                | [`savings/`](savings)                                   | `tabung_create_goal`       |
| **Kembara**     | Travel wallet: balances and convert at Sera rates                         | [`travel/`](travel)                                     |                            |
| **Derma**       | Donation or tip page                                                      | [`donate/`](donate)                                     | `derma_create_page`        |
| **Yuran**       | Pay fees abroad with a reference and receipt                              | [`fees/`](fees)                                         | `yuran_create_fee_link`    |
| Kedai Pay       | Shop checkout, payment links and QR (already open source)                 | [sera-cx/sera-pay](https://github.com/sera-cx/sera-pay) |                            |

[`catalog.json`](catalog.json) is the Explore listing for all of them.

![Gaji, Kongsi, Pulang and Invoice on live Sepolia quotes](docs/screens.png)

![Minta, Bayar Pukal, Duit Raya, Kutu, Tabung, Kembara, Derma and Yuran](docs/screens-more.png)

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
npm run dev -w payroll     # or any app folder: kutu, travel, fees, …
```

Each app builds to static files (`npm run build -w payroll` → `payroll/out/`) that work from a domain root. Set `BASE_PATH=/store/payroll` to serve under a path instead. Sera serves all of them from one container (`apps/Dockerfile`) at `agents.sera.cx/store/<app>/`, with the store page (built from `catalog.json` by `store/build.mjs`) at `/store/` and `catalog.json` at `/store/catalog.json`; see [DEPLOY.md](../DEPLOY.md#starter-apps-store-at-agentsseracxstore).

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
- `<BatchPay>` pays a list of people, one signature each, with a total up front.
- `<ShareLink>` (link + QR), `useHashPlan`, `useReceipts` (payments in, from on-chain logs) and `balancesOf`.
- `planLink` / `readHashState` share state in a link.
- `<PayPanel>` falls through to the next stablecoin Sera can quote when a pair has no liquidity.

## Singapore edition (Chinese names)

The same twelve apps ship a Singapore edition. Only names, defaults, example text and local notes change; the money path is identical. Settings live in [`kit/src/region.ts`](kit/src/region.ts).

| App           | Malaysia    | Singapore               |
| ------------- | ----------- | ----------------------- |
| payroll       | Gaji        | 发薪 Fāxīn              |
| split-bills   | Kongsi      | 分账 Fēnzhàng           |
| send-home     | Pulang      | 汇家 Huìjiā             |
| invoices      | Invoice     | 发票 Fāpiào             |
| request-money | Minta       | 收款 Shōukuǎn           |
| bulk-pay      | Bayar Pukal | 批量付 Pīliàng fù       |
| gift-money    | Duit Raya   | 红包 Hóngbāo            |
| kutu          | Kutu        | 标会 Biāohuì            |
| savings       | Tabung      | 储钱罐 Chǔqiánguàn      |
| travel        | Kembara     | 旅行钱包 Lǚxíng qiánbāo |
| donate        | Derma       | 乐捐 Lèjuān             |
| fees          | Yuran       | 学费 Xuéfèi             |

Singapore defaults: SGD first, pay from XSGD, Chinese New Year first in 红包 with 新年快乐，恭喜发财, send-home corridors led by MYR, INR, PHP, IDR and CNH, and notes on CPF (发薪) and InvoiceNow (发票).

Pick the edition with `window.__SERA_HOST__.region` (the Sera app sets it), `?region=sg` in the URL, or `NEXT_PUBLIC_SERA_REGION=sg` at build time. `catalog.json` carries each app's Singapore name under `regions.sg`, and the `list_sera_apps` MCP tool takes `region: "sg"`.

![Singapore edition](docs/screens-sg.png)

## Known limits

- Singapore edition: some in-page copy still uses the Malay app names (e.g. "Start a kutu", "Tabung only tracks…"), and the bulk-pay CSV sample is in MYR.

- Sera has no recurring payments, so Gaji's payday is a reminder (calendar file) and the employer runs payroll with one signature per person. Unattended payday runs need the Sera app's allowance backend.
- On Sepolia today only USDC↔MYRT, USDC↔USDT and MYRT↔XSGD quote. Other corridors show "no liquidity" until Sera's quote routes them; apps pick them up with no change.
- Sera charges a flat network fee per swap (about $1 on Sepolia), which matters for small bill shares.
- Cash-out to a bank account needs a licensed off-ramp partner and is out of scope here.

## Tested on Sepolia

A real payment through `kit/pay` from the project's Sepolia test wallet: 67.91 MYRT in, 20.01 XSGD delivered (quote → permit → signed Intent → Sera settlement), Sera trade `ff6c32f0-171d-4629-9bb6-d3d32922542e`.
