# syntax=docker/dockerfile:1.7

# Slow-but-safe for small VMs: serialize stages, cap heap, single Next worker.
FROM node:22-alpine AS base
WORKDIR /app

FROM base AS dependencies
RUN apk add --no-cache libc6-compat
COPY package.json package-lock.json ./
ENV NODE_OPTIONS="--max-old-space-size=1536"
RUN --mount=type=cache,target=/root/.npm \
    npm ci --no-audit --no-fund

FROM base AS build
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_API_DOMAINS
ENV NEXT_PUBLIC_API_DOMAINS=$NEXT_PUBLIC_API_DOMAINS
# WhatsApp Cloud API Embedded Signup (MetaCloudConnectPanel); empty = manual connect only
ARG NEXT_PUBLIC_META_APP_ID
ENV NEXT_PUBLIC_META_APP_ID=$NEXT_PUBLIC_META_APP_ID
ARG NEXT_PUBLIC_META_WA_CONFIG_ID
ENV NEXT_PUBLIC_META_WA_CONFIG_ID=$NEXT_PUBLIC_META_WA_CONFIG_ID
ARG NEXT_PUBLIC_META_UNIFIED_CONFIG_ID
ENV NEXT_PUBLIC_META_UNIFIED_CONFIG_ID=$NEXT_PUBLIC_META_UNIFIED_CONFIG_ID
ENV NEXT_TELEMETRY_DISABLED=1
# Cap heap at 1536MB + force single CPU worker (avoids OOM on small 4GB VMs)
ENV NODE_OPTIONS="--max-old-space-size=1536"
ENV NEXT_CPU_COUNT=1
ENV UV_THREADPOOL_SIZE=2
RUN --mount=type=cache,target=/app/.next/cache \
    npm run build

FROM base AS production
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# Serialize: do not start production (apk / layer copies) while next build runs
COPY --from=build /app/package.json /tmp/.build-complete
RUN apk add --no-cache libc6-compat

COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/next.config.ts ./
COPY package.json ./

EXPOSE 3000
ENV PORT=3000
CMD ["npm", "run", "start"]
