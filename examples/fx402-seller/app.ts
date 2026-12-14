/**
 * A paid endpoint priced in the seller's own token. Buyers pay in any stablecoin
 * Sera can route; the seller always receives `PRICE` of `ASSET`.
 *
 * x402 v2 over HTTP: 402 + PAYMENT-REQUIRED, retry with PAYMENT-SIGNATURE,
 * 200 + PAYMENT-RESPONSE. Uses the `upfront` flow when SETTLE_FIRST=true.
 */
import { Hono } from "hono";

export interface SellerConfig {
  network: string; // eip155:11155111
  asset: string; // token the seller wants, e.g. Sera's Sepolia EURC
  price: string; // atomic units of asset
  payTo: string;
  facilitatorUrl: string; // e.g. http://127.0.0.1:8403
  seraApi: string;
  settleFirst?: boolean;
  fetch?: typeof fetch;
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");
const unb64 = (s: string) => JSON.parse(Buffer.from(s, "base64").toString("utf8"));

export function sellerApp(cfg: SellerConfig) {
  const f = cfg.fetch ?? fetch;
  const app = new Hono();
  const requirements = {
    scheme: "fx",
    network: cfg.network,
    amount: cfg.price,
    asset: cfg.asset,
    payTo: cfg.payTo,
    maxTimeoutSeconds: 120,
    extra: {
      assetTransferMethod: "sera-intent",
      seraApi: cfg.seraApi,
      quoteUrl: `${cfg.facilitatorUrl}/fx/quote`,
      ...(cfg.settleFirst ? { paymentFlow: "upfront" } : {}),
    },
  };
  const call = async (path: string, paymentPayload: unknown) => {
    const r = await f(`${cfg.facilitatorUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ x402Version: 2, paymentPayload, paymentRequirements: requirements }),
    });
    return r.json() as Promise<Record<string, unknown>>;
  };

  app.get("/report", async (c) => {
    const resource = {
      url: c.req.url,
      description: "FX market report",
      mimeType: "application/json",
    };
    const sig = c.req.header("payment-signature");
    if (!sig) {
      const pr = {
        x402Version: 2,
        error: "PAYMENT-SIGNATURE header is required",
        resource,
        accepts: [requirements],
      };
      c.header("PAYMENT-REQUIRED", b64(pr));
      return c.json(pr, 402);
    }
    let payment: unknown;
    try {
      payment = unb64(sig);
    } catch {
      return c.json({ error: "malformed PAYMENT-SIGNATURE" }, 400);
    }

    let settled: Record<string, unknown> | undefined;
    if (cfg.settleFirst) {
      settled = await call("/settle", payment);
      if (!settled.success) return c.json({ error: settled.errorReason }, 402);
    } else {
      const v = await call("/verify", payment);
      if (!v.isValid) return c.json({ error: v.invalidReason }, 402);
    }

    const body = { report: "EUR/USD steady; MYR firm", generatedAt: new Date().toISOString() };

    if (!settled) {
      settled = await call("/settle", payment);
      if (!settled.success) return c.json({ error: settled.errorReason }, 402);
    }
    c.header("PAYMENT-RESPONSE", b64(settled));
    return c.json(body);
  });
  return app;
}
