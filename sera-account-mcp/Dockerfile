# mcp.sera.cx — signed-in MCP and "Sign in with Sera".
# Build from the repository root:  docker build -f sera-account-mcp/Dockerfile .
FROM node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY sera-guardian/package.json ./sera-guardian/
COPY sera-account-mcp/package.json ./sera-account-mcp/
RUN npm ci --workspace=sera-account-mcp --workspace=sera-guardian --include-workspace-root --no-audit --no-fund
COPY sera-guardian/src ./sera-guardian/src
COPY sera-guardian/tsconfig.json ./sera-guardian/
COPY sera-account-mcp/src ./sera-account-mcp/src
COPY sera-account-mcp/tsconfig.json ./sera-account-mcp/
RUN npm run typecheck --workspace=sera-account-mcp
RUN npm prune --omit=dev --workspace=sera-account-mcp --workspace=sera-guardian --include-workspace-root
RUN mkdir -p /app/sera-account-mcp/node_modules /app/sera-guardian/node_modules

FROM node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/tsconfig.base.json ./tsconfig.base.json
COPY --from=build /app/sera-guardian ./sera-guardian
COPY --from=build /app/sera-account-mcp ./sera-account-mcp
USER node
WORKDIR /app/sera-account-mcp
EXPOSE 8788
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD wget -q -O- http://127.0.0.1:8788/health || exit 1
CMD ["node", "--import", "tsx", "src/main.ts"]
