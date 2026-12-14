/**
 * HTTP surface (x402 v2 facilitator interface §7):
 *   GET  /supported
 *   POST /verify
 *   POST /settle
 *   POST /fx/quote   helper for payers: exact-output quote ready to sign
 */
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { FxFacilitator, NetworkBackend } from "./facilitator.js";
import { GasTooHighError, QuoteError, quoteExactOutput } from "./quote.js";
import { RateLimiter } from "./ratelimit.js";
import { FacilitatorRequestSchema, PaymentRequirementsSchema } from "./types.js";

const QuoteBody = z.object({
  requirements: PaymentRequirementsSchema,
  payer: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  inputToken: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
});

export function buildApp(
  fac: FxFacilitator,
  backends: NetworkBackend[],
  opts: {
    bearer?: string;
    quoteBearer?: string;
    quotePerMinute?: number;
    trustProxy?: boolean;
  } = {},
) {
  const app = new Hono();
  app.use("*", bodyLimit({ maxSize: 32 * 1024 }));
  app.use("*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });
  // Optional static bearer on the state-changing endpoint.
  app.use("/settle", async (c, next) => {
    if (opts.bearer && c.req.header("authorization") !== `Bearer ${opts.bearer}`) {
      return c.json({ error: "unauthorized" }, 401);
    }
    await next();
  });

  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/supported", (c) => c.json(fac.supported()));

  app.post("/verify", async (c) => {
    const parsed = FacilitatorRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ isValid: false, invalidReason: "invalid_payload" }, 400);
    return c.json(await fac.verify(parsed.data));
  });

  app.post("/settle", async (c) => {
    const parsed = FacilitatorRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        { success: false, errorReason: "invalid_payload", transaction: "", network: "" },
        400,
      );
    }
    return c.json(await fac.settle(parsed.data));
  });

  // Each /fx/quote call creates up to 5 Sera quotes, so it is the endpoint
  // someone would spam. Limit per client IP; optionally require a bearer.
  const limiter = new RateLimiter(opts.quotePerMinute ?? 30);
  app.post("/fx/quote", async (c) => {
    if (opts.quoteBearer && c.req.header("authorization") !== `Bearer ${opts.quoteBearer}`) {
      return c.json({ error: "unauthorized" }, 401);
    }
    const ip =
      (opts.trustProxy ? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() : undefined) ??
      (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming
        ?.socket?.remoteAddress ??
      "unknown";
    if (!limiter.take(ip)) {
      c.header("Retry-After", "60");
      return c.json({ error: "rate_limited" }, 429);
    }
    const parsed = QuoteBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const backend = backends.find((b) => b.network === parsed.data.requirements.network);
    if (!backend) return c.json({ error: "invalid_network" }, 400);
    try {
      const q = await quoteExactOutput(backend.sera, parsed.data);
      return c.json(q);
    } catch (e) {
      if (e instanceof GasTooHighError)
        return c.json({ error: "fx_gas_too_high", detail: e.message }, 422);
      if (e instanceof QuoteError)
        return c.json({ error: "fx_no_liquidity", detail: e.message }, 422);
      return c.json({ error: "quote_failed" }, 502);
    }
  });

  return app;
}
