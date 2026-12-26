# syntax=docker/dockerfile:1

# ---------- Stage 1: Install deps & build ----------
FROM node:24-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json prisma7.config.ts ./
COPY prisma ./prisma
COPY src ./src

# Generate Prisma 7 client into src/generated/prisma and compile TypeScript to dist/
RUN npm run db:generate && npm run build

# ---------- Stage 2: Production dependencies only ----------
FROM node:24-slim AS prod-deps

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ---------- Stage 3: Minimal production runtime ----------
FROM node:24-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=5000
ENV RUN_WORKERS=true

COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/dist ./dist

USER node

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "const port = process.env.PORT || 5000; fetch('http://127.0.0.1:' + port + '/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1));"

CMD ["node", "dist/server.js"]




# docker run -d --name tomato-live -p 5000:5000 \
#   -e DATABASE_URL="postgresql://user:password@host:5432/tomato_live?schema=public" \
#   -e REDIS_HOST="host" \
#   -e REDIS_PORT="6379" \
#   tomato-live:prod