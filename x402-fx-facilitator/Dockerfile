# Sera FX402 facilitator image. Keyless: holds no private key and no funds.
# ── build ──────────────────────────────────────────────────────────────
FROM node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS build
RUN apk add --no-cache python3 make g++
WORKDIR /app
COPY package.json package-lock.json* tsconfig.base.json ./
COPY x402-fx-facilitator/package.json x402-fx-facilitator/tsconfig.json x402-fx-facilitator/tsconfig.build.json ./x402-fx-facilitator/
RUN npm install --workspace=sera-x402-fx --include-workspace-root --no-audit --no-fund
COPY x402-fx-facilitator/src ./x402-fx-facilitator/src
RUN npm run build --workspace=sera-x402-fx
RUN npm prune --omit=dev --workspace=sera-x402-fx --include-workspace-root
RUN mkdir -p /app/x402-fx-facilitator/node_modules

# ── runtime ────────────────────────────────────────────────────────────
FROM node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8403 FX_TRUST_PROXY=true
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/x402-fx-facilitator/node_modules ./x402-fx-facilitator/node_modules
COPY --from=build /app/x402-fx-facilitator/dist ./x402-fx-facilitator/dist
COPY --from=build /app/x402-fx-facilitator/package.json ./x402-fx-facilitator/package.json
RUN mkdir -p /data && chown node:node /data
USER node
WORKDIR /app/x402-fx-facilitator
EXPOSE 8403
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q -O- http://127.0.0.1:8403/health || exit 1
CMD ["node", "dist/main.js"]
