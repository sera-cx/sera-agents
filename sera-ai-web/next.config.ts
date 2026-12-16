import type { NextConfig } from "next";

const account = process.env.NEXT_PUBLIC_SERA_ACCOUNT_URL ?? "https://mcp.sera.cx";
const rpc = process.env.NEXT_PUBLIC_RPC_URL ?? "https://*.publicnode.com";

// Every host the browser talks to. Privy and WalletConnect lists follow sera-fx-app's next.config.js.
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://auth.privy.io https://*.privy.io https://*.privy.systems",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  [
    "connect-src 'self'",
    "https://auth.privy.io https://*.privy.io wss://*.privy.io https://*.privy.systems wss://*.privy.systems",
    "https://*.walletconnect.com wss://*.walletconnect.com https://*.walletconnect.org wss://*.walletconnect.org",
    "https://*.sera.cx",
    new URL(account).origin,
    rpc.startsWith("https://*") ? rpc : new URL(rpc).origin,
  ].join(" "),
  "frame-src 'self' https://auth.privy.io https://*.privy.io https://verify.walletconnect.com https://verify.walletconnect.org https://challenges.cloudflare.com https://oauth.telegram.org",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const config: NextConfig = {
  output: "standalone",
  // This app has its own lockfile inside the sera-agents repo: trace and bundle from this folder only.
  outputFileTracingRoot: process.cwd(),
  turbopack: { root: process.cwd() },
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
          },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
    ];
  },
};

export default config;
