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
import { QuoteError, quoteExactOutput } from "./quote.js";
import { FacilitatorRequestSchema, PaymentRequirementsSchema } from "./types.js";

const QuoteBody = z.object({
  requirements: PaymentRequirementsSchema,
  payer: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  inputToken: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
});

export function buildApp(
  fac: FxFacilitator,
  backends: NetworkBackend[],
  opts: { bearer?: string } = {},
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

  app.post("/fx/quote", async (c) => {
    const parsed = QuoteBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const backend = backends.find((b) => b.network === parsed.data.requirements.network);
    if (!backend) return c.json({ error: "invalid_network" }, 400);
    try {
      const q = await quoteExactOutput(backend.sera, parsed.data);
      return c.json(q);
    } catch (e) {
      if (e instanceof QuoteError)
        return c.json({ error: "fx_no_liquidity", detail: e.message }, 422);
      return c.json({ error: "quote_failed" }, 502);
    }
  });

  return app;
}
