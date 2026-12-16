# ai.sera.cx — the Sera AI web app. Build from this folder:
#   docker build -t sera-ai-web --build-arg NEXT_PUBLIC_PRIVY_APP_ID=... --build-arg NEXT_PUBLIC_PRIVY_CLIENT_ID=... sera-ai-web
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# NEXT_PUBLIC_* values are compiled into the browser bundle, so they are build args.
ARG NEXT_PUBLIC_PRIVY_APP_ID
ARG NEXT_PUBLIC_PRIVY_CLIENT_ID
ARG NEXT_PUBLIC_SERA_NETWORK=sepolia
ARG NEXT_PUBLIC_SERA_ACCOUNT_URL=https://mcp.sera.cx
ARG NEXT_PUBLIC_SERA_WEB_URL=https://fx.sera.cx
ARG NEXT_PUBLIC_RPC_URL
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run typecheck && npm test && npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3100 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD wget -q -O- http://127.0.0.1:3100/api/health || exit 1
CMD ["node", "server.js"]
