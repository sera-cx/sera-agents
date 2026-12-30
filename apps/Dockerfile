# The starter apps store as one static site, served at agents.sera.cx/store/:
# /store/ (the store page), /store/<app>/ (each app), /store/catalog.json.
# Build context is apps/. Public build-time settings only (no secrets):
#   PRIVY_APP_ID   Privy app id for browser sign-in (optional; demo mode without)
#   SERA_NETWORK   sepolia (default) or mainnet
FROM node:22-alpine AS build
WORKDIR /src
COPY . .
RUN npm ci --no-audit --no-fund
ARG PRIVY_APP_ID=""
ARG SERA_NETWORK="sepolia"
ENV NEXT_PUBLIC_PRIVY_APP_ID=$PRIVY_APP_ID \
    NEXT_PUBLIC_SERA_NETWORK=$SERA_NETWORK \
    NEXT_TELEMETRY_DISABLED=1
RUN set -e; mkdir -p /site/store; \
    for app in payroll split-bills send-home invoices request-money bulk-pay gift-money kutu savings travel donate fees; do \
      BASE_PATH="/store/$app" npm run build -w "$app"; \
      cp -r "$app/out" "/site/store/$app"; \
    done; \
    cp catalog.json /site/store/catalog.json; \
    node store/build.mjs /site/store

FROM nginx:alpine@sha256:785835ea65db4bba6f021acc0f3be91b0fef76a53fe41f8588c6698d2aed0606
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /site /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
