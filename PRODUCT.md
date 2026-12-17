# Product

<!-- impeccable:product-schema 1 -->

Product context for Impeccable (`.claude/skills/impeccable`). Every `/impeccable` command reads this file. Keep it to confirmed facts; visual rules belong in `DESIGN.md`.

## Platform

web

## Users

- People who hold or use stablecoins on Sera and want to move money without thinking about chains, tokens or wallets: paying someone, receiving, sending money home every month, splitting bills, paying an invoice or booking something.
- Primary markets today are Malaysia and Singapore (the starter apps ship MY and SG editions); amounts and currencies are local (MYR, SGD) as well as USD.
- Developers and agent builders who integrate Sera through MCP, x402/FX402 and the gateway (docs site and templates in this repo).

## Product Purpose

Sera Agent lets people do anything with stablecoins through an AI agent. The in-app assistant is named **Sera** and is opened from the "AI" centre button in the Sera mobile app. The browser version, Sera AI at ai.sera.cx (`sera-ai-web/`), ships first. Success means a person can ask Sera in plain words to pay, receive, remit, book or schedule, approve it safely, and see where their money went.

## Positioning

Sera uses existing stablecoins that Sera supports (no Sera coin) and handles cross-currency settlement (FX402) for the person. The assistant acts on the same wallet and account as sera.cx; the wallet provider is Privy.

## Operating Context

- Sera AI web (ai.sera.cx): AI chat is home. Tool results appear as chat cards ("Waiting for you" leads to an Approve screen with passkey; "Going out soon" has a 10-minute Cancel). Side panel shows balance and items waiting. Tabs: Sera AI, Wallet, Apps, Me. On a phone browser the tabs are a bottom tab bar.
- Mobile app: same structure; the Apps tab is called "Browser" there and a people-messaging Chat tab exists.
- Starter apps (`apps/`): small open-source apps for the Apps/Browser tab (payroll, split bills, send home, invoices and others), MY and SG editions, served at apps.sera.cx.
- Developer surfaces: landing page (`index.html`) and docs (`docs/`).

## Capabilities and Constraints

- Every money movement needs explicit approval (passkey) unless the person set up an allowance; payments queue with a short cancel window.
- Wallets can hold many stablecoins: group by currency, sort by value, show the top 5 with "Show all" and search, hide dust under $1.
- Coming next: Markets with Ondo tokenized stocks and XAUT gold, traded with stablecoins. Ondo is not available to US/UK persons, so eligibility must be gated. Trades always need approval.
- Testnet (Sepolia) first; mainnet later.

## Brand Commitments

- Name: "Sera" (the assistant) and "Sera AI" (the web app). The binding brand guide is https://sera.cx/brand. Read it before visual work and record its tokens in `DESIGN.md` with `/impeccable document`.
- Existing developer site tokens live in `tailwind.config.js` (ink/chalk neutrals, mint accent, Inter and JetBrains Mono). Check them against the brand guide; the brand guide wins.
- The bar is world-class UI/UX.

## Evidence on Hand

- Starter app screenshots and design canvas exist outside the repo. No real customer testimonials, usage numbers or partner logos are confirmed: do not invent any.

## Product Principles

_Inferred from project decisions so far; confirm or edit._

1. Money is serious: every send is clear about who, how much, in which currency, and what it costs, before approval.
2. Plain words over crypto words. Say "dollars" or "ringgit", not token tickers, unless the person asks.
3. The person stays in control: approve, cancel and see every transaction easily.
4. One assistant for everything, with focused apps for repeat jobs.

## Accessibility & Inclusion

_Inferred; confirm or edit._ Target WCAG 2.2 AA. Many users are on mid-range Android phones and mobile data; keep pages light and fast. Copy must be easy for non-native English readers.
