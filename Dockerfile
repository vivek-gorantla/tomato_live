# syntax=docker/dockerfile:1

# ==============================================================================
# Tomato Live — Production Dockerfile (API + Async Workers + Optional Migrations)
#
# Build (default single-container mode: API + embedded BullMQ/outbox workers):
#   docker build -t tomato-live:prod .
#
# Run:
#   docker run -d --name tomato-live -p 5000:5000 \
#     -e DATABASE_URL="postgresql://user:pass@host:5432/tomato_live?schema=public" \
#     -e REDIS_HOST="host" \
#     -e REDIS_PORT="6379" \
#     -e JWT_ACCESS_SECRET="replace-with-32+-char-secret" \
#     -e JWT_REFRESH_SECRET="replace-with-different-32+-char-secret" \
#     -e PAYMENT_WEBHOOK_SECRET="whsec_aiopen_r2_test" \
#     -e ENABLE_EVAL_HOOKS="true" \
#     -e RUN_WORKERS="true" \
#     -e RUN_MIGRATIONS="true" \
#     -e CORS_ORIGINS="http://localhost:3000" \
#     tomato-live:prod
#
# Optional split deployment targets:
#   docker build --target worker -t tomato-live-worker:prod .
#   docker build --target migrator -t tomato-live-migrator:prod .
# ==============================================================================

# ---------- Stage 1: Install all dependencies & build TypeScript ----------
FROM node:24-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json prisma7.config.ts ./
COPY prisma ./prisma
COPY src ./src

# Generate Prisma 7 client into src/generated/prisma and compile src/ -> dist/
RUN npm run db:generate && npm run build

# ---------- Stage 2: Production runtime dependencies + pinned Prisma CLI ----------
FROM node:24-slim AS prod-deps

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
    && npm install --no-save --no-audit --no-fund prisma@7.10.1 \
    && npm cache clean --force

# ---------- Stage 3: Standalone migration runner (optional target) ----------
FROM builder AS migrator

ENV NODE_ENV=production
CMD ["./node_modules/.bin/prisma", "migrate", "deploy", "--config", "prisma7.config.ts"]

# ---------- Stage 4: Minimal production base ----------
FROM node:24-slim AS runtime-base

WORKDIR /app

# Install CA certificates for TLS Postgres/Redis and Azure OpenAI/Foundry calls
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    PORT=5000 \
    RUN_WORKERS=true \
    RUN_MIGRATIONS=false \
    ENABLE_EVAL_HOOKS=false \
    PAYMENT_WEBHOOK_TOLERANCE_SECONDS=300

COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/prisma7.config.ts ./prisma7.config.ts
COPY --from=builder --chown=node:node /app/prisma ./prisma
COPY --from=builder --chown=node:node /app/dist ./dist

COPY --chown=node:node docker-entrypoint.sh ./docker-entrypoint.sh
# Strip potential Windows CRLF endings so /bin/sh always executes cleanly
RUN sed -i 's/\r$//' ./docker-entrypoint.sh && chmod +x ./docker-entrypoint.sh

USER node

ENTRYPOINT ["./docker-entrypoint.sh"]

# ---------- Stage 5: Standalone worker target (optional split deploy) ----------
FROM runtime-base AS worker

ENV RUN_WORKERS=true
CMD ["node", "dist/workers/index.js"]

# ---------- Stage 6: Default API runtime (single deployable with workers) ----------
FROM runtime-base AS runner

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "const port = process.env.PORT || 5000; fetch('http://127.0.0.1:' + port + '/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1));"

CMD ["node", "dist/server.js"]
