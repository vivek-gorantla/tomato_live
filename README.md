# 🍅 Tomato Live

**Real-time food order dispatch, rider location ingestion, live SSE tracking with dynamic ETA, signed idempotent payments, and grounded AI support backend.**

Built for high concurrency (50,000 orders/day city scale) with **zero double assignments**, **strict per-rider capacity enforcement**, **route-aware 2-order batching**, and **surge-aware dynamic dispatch**.

> **Interactive OpenAPI Docs:** `/docs` &nbsp;·&nbsp; **OpenAPI JSON:** `/docs/openapi.json` &nbsp;·&nbsp; **Deep Dive:** [ARCHITECTURE.md](ARCHITECTURE.md)

---

## System Architecture

![Tomato Live System Architecture](docs/images/architecture-overview.jpg)

### Safe Concurrent Dispatch Flow
![Tomato Live Safe Concurrent Dispatch Flow](docs/images/dispatch-concurrency-flow.jpg)

### High-Frequency GPS & Live SSE Tracking Pipeline
![Tomato Live Realtime GPS and SSE Tracking Pipeline](docs/images/realtime-tracking-pipeline.jpg)

---

## Live Load Test Results (Verified Locally)

Executed via `npm run simulate` (**200 orders, 100 moving riders, 10 restaurants, 50 customers, `rider_capacity=2`, 5s GPS pings over 120s**):

| Metric | Result | Target |
| :--- | :--- | :--- |
| Orders Created / Paid / Ready | **200 / 200 / 200** | 100% |
| Orders Assigned / Delivered | **205 / 205**\* | 100% |
| **Double Assignments** | **0** | **0** |
| **Capacity Violations** | **0** (`maxConcurrent: 2`) | **0** |
| GPS Location Pings Sent / Failed | **2,641 / 0** | 0% loss |
| API / Webhook Errors | **0** | 0 |
| Dispatch Latency (`READY → Accepted`) | **p50 4.5s · p95 7.6s · p99 8.8s**\*\* | Seconds |

<sub>\* Includes 5 previously stuck `READY_FOR_PICKUP` orders automatically rescued and delivered by the reconciliation/retry worker once riders came online.<br>\*\* Measured end-to-end including the 2s outbox poll interval and 5s rider offer-polling interval inside the simulator.</sub>

---

## Feature Checklist

### Core Requirements
- [x] **M1 Auth & Roles:** JWT access + rotating refresh sessions, bcrypt, RBAC (`CUSTOMER`, `RESTAURANT`, `RIDER`, `ADMIN`), Zod validation, uniform error envelope.
- [x] **M2 Order State Machine & Idempotency:** Strict transitions (`PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED` + `PREPARING`, `CANCELLED`, `REJECTED`), `Idempotency-Key` deduplication with SHA-256 request hash, atomic stock decrement/restock.
- [x] **M3 Rider Locations:** Atomic Redis Lua script (`GEOADD` + 60s heartbeat TTL + stale timestamp drop), automatic 60s offline detection, throttled PostgreSQL breadcrumbs (15s / 50m).
- [x] **M4 Async Concurrent Dispatch:** Transactional outbox (`FOR UPDATE SKIP LOCKED`) → BullMQ queues (`dispatch`, `offer-expiry`), 30s timeout + auto-redispatch, reconciliation sweep, row locking + CAS + partial unique index.
- [x] **M5 Live Tracking & ETA:** SSE stream with Redis Pub/Sub fan-out, `Last-Event-ID` replay buffer (50 events), single-use opaque tickets, phase-aware Haversine ETA with road factor & blended sensor speed.
- [x] **M6 Payment Webhooks:** Raw-body HMAC-SHA256 verification (`t=<unix>,v1=<hex>`), ±300s timestamp replay window, DB-level idempotency, strict amount verification, `402 PAYMENT_REQUIRED` gate before accepting unpaid orders.
- [x] **M7 AI Support & Delay Intelligence:** `POST /api/support/ask` answers strictly from real backend tool calls (forced grounding defense-in-depth); ops delay classifier with deterministic SLA fallback.

### Good to Have & Bonus (+30)
- [x] **G1 Integration Tests for Dispatch Races:** [tests/eval-contract-and-races.test.ts](tests/eval-contract-and-races.test.ts) & [tests/dispatch-e2e.test.ts](tests/dispatch-e2e.test.ts).
- [x] **G2 Simulator Script:** [scripts/simulator.ts](scripts/simulator.ts) (200 orders + 100 moving riders; supports 300-order eval stress mode).
- [x] **Bonus — Route-Aware 2-Order Batching:** Detour & stop-sequence scoring (`P1 → P2 → D1/D2`) with same-restaurant preference.
- [x] **Bonus — Surge-Aware Assignment:** Live zone demand/supply ratio (`1.0x` → `2.0x`), dynamic radius expansion (`5 km` → `12 km`), surge batch detour tolerance, and live `GET /api/dispatch/surge`.
- [x] **Bonus — Layered Rate Limiting:** Global, auth, refresh, SSE ticket, AI support, and per-rider GPS limiters (with simulator/webhook exemptions).

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| Runtime & API | Node.js 24, TypeScript (strict, ESM), Express 5 |
| Database & ORM | PostgreSQL 17, Prisma 7 (`@prisma/adapter-pg`) |
| Cache, Geo & Realtime | Redis 7 (`ioredis`, GEOSEARCH, Lua, Pub/Sub, Streams/Lists) |
| Async Queues | BullMQ (`dispatch`, `offer-expiry`) + Transactional Outbox |
| Docs & Validation | OpenAPI 3.0.3 (`swagger-ui-express` at `/docs`), Zod 4 |
| AI Support | Azure OpenAI / Microsoft Foundry (`@azure/identity`) + deterministic fallback |
| Observability & Security | Pino structured logging, Helmet, CORS allowlist, `express-rate-limit` |
| Testing | Jest 30 + Supertest (41 suites / 242 tests) |

---

## Quick Start (Local)

### 1. Prerequisites
- Node.js 20+ (24 recommended)
- Docker (for PostgreSQL 17 & Redis 7)

### 2. Start Infrastructure & Install
```bash
docker compose up -d
npm install
```

### 3. Configure Environment
```bash
cp .env.example .env
```
Minimum values for local testing / evaluation:
```env
DATABASE_URL=postgresql://tomato:tomato_dev@localhost:5432/tomato_live?schema=public
REDIS_HOST=localhost
REDIS_PORT=6379
JWT_ACCESS_SECRET=replace-with-a-strong-random-access-secret-min-32-chars
JWT_REFRESH_SECRET=replace-with-a-different-strong-refresh-secret-min-32-chars
PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test
ENABLE_EVAL_HOOKS=true
RUN_WORKERS=true
```

### 4. Generate Client, Migrate & Build
```bash
npm run db:generate
npx prisma migrate deploy --config prisma7.config.ts
npm run build
```

### 5. Run the Backend
- **Single-process (API + embedded workers):**
  ```bash
  npm run dev         # development with hot reload
  # or
  npm start           # production build (dist/server.js)
  ```
- **Split API + Worker processes:**
  ```bash
  # Terminal 1 (set RUN_WORKERS=false)
  npm run dev
  # Terminal 2
  npm run worker
  ```

Open **`http://localhost:5000/docs`** for interactive API documentation.

---

## Docker Deployment

The multi-stage [Dockerfile](Dockerfile) supports single-container deployment (default), split workers, and standalone migrations:

```bash
# Build production image
docker build -t tomato-live:prod .

# Run single container (auto-migrates + API + embedded workers)
docker run -d --name tomato-live -p 5000:5000 \
  -e DATABASE_URL="postgresql://user:pass@host:5432/tomato_live?schema=public" \
  -e REDIS_HOST="host" \
  -e REDIS_PORT="6379" \
  -e JWT_ACCESS_SECRET="replace-with-32+-char-secret" \
  -e JWT_REFRESH_SECRET="replace-with-different-32+-char-secret" \
  -e PAYMENT_WEBHOOK_SECRET="whsec_aiopen_r2_test" \
  -e ENABLE_EVAL_HOOKS="true" \
  -e RUN_WORKERS="true" \
  -e RUN_MIGRATIONS="true" \
  -e CORS_ORIGINS="http://localhost:3000" \
  tomato-live:prod
```

Optional split deployment targets:
```bash
docker build --target worker -t tomato-live-worker:prod .
docker build --target migrator -t tomato-live-migrator:prod .
```

### Key Environment Variables
| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `5000` | HTTP server port |
| `DATABASE_URL` | *(required)* | PostgreSQL connection URL |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` | `localhost` / `6379` | Redis connection settings |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | *(required)* | Distinct JWT secrets (≥ 32 chars) |
| `PAYMENT_WEBHOOK_SECRET` | dev fallback | HMAC-SHA256 signing secret (≥ 16 chars in prod; set `whsec_aiopen_r2_test` for eval) |
| `PAYMENT_WEBHOOK_TOLERANCE_SECONDS` | `300` | Max timestamp skew/age allowed for webhook `t=` header |
| `ENABLE_EVAL_HOOKS` | `false` | Mounts `POST /api/eval/actors` when `true` |
| `RUN_WORKERS` | `false` (`true` in Docker) | Runs outbox, dispatch, expiry, and reconcile workers in-process |
| `RUN_MIGRATIONS` | `false` | Runs `prisma migrate deploy` in Docker entrypoint on boot |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated exact allowed origins (no `*`) |
| `AZURE_PROJECT_BASEURL` / `AZURE_MODEL_DEPLOYMENT` | *(optional)* | Azure OpenAI / Microsoft Foundry settings for AI support |

---

## API Contract (`/api/*`)

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/eval/actors` | `ENABLE_EVAL_HOOKS=true` | Provisions riders (seeded in Redis GEO + 60s heartbeat), restaurants (w/ default menu item), and customers with JWTs |
| `POST` | `/api/orders` | `CUSTOMER` + `Idempotency-Key` | Creates an order idempotently (camelCase & snake_case); returns `{ id, status, total, ... }` |
| `GET` | `/api/orders/:id` | Owner / Restaurant / Rider / Admin | Fetches order details (`id`, `status`, `total`, items, status history) |
| `POST` | `/api/orders/:id/status` | Role & ownership checked | Accepts `ACCEPTED`, `READY`, `PICKED_UP`, `DELIVERED`, `CANCELLED`, `REJECTED` (and internal enums); enforces payment before `ACCEPTED` (`402`) |
| `POST` | `/api/riders/:id/location` | `RIDER` / `ADMIN` | Ingests GPS ping (`lat`/`lng` or `latitude`/`longitude`) via atomic Redis Lua |
| `GET` | `/api/riders/:id/offers` | `RIDER` / `ADMIN` | Returns `{ "offers": [{ "offer_id", "order_id", "status", "expires_at" }] }` |
| `POST` | `/api/riders/:id/offers/:offerId/accept` | `RIDER` | Atomically accepts offer under locks + CAS |
| `GET` | `/api/orders/:id/track` | Bearer JWT or `?ticket=` | Live SSE stream (`text/event-stream`) with rider location, status, and ETA |
| `POST` | `/api/payments/webhook` | `X-Signature` HMAC-SHA256 | Raw-body verified, replay-protected, idempotent webhook handler |
| `GET` | `/api/dispatch/surge?lat=&lng=` | Authenticated | Live zone surge level, multiplier, demand/supply ratio, and radius |
| `POST` | `/api/support/ask` | `CUSTOMER` | Grounded AI answer built strictly from live order/delivery tool calls |
| `GET` | `/api/v1/health` | Public | Health check |
| `GET` | `/docs` | Public | Swagger UI (OpenAPI 3.0.3) |

*(Additional versioned endpoints for auth, restaurants, menus, payment initiation, SSE stream tickets, location history, active deliveries, and ops delay analytics are mounted under `/api/v1/*`.)*

### Payment Webhook Signing Example
```bash
TS=$(date +%s)
BODY='{"id":"evt_001","type":"payment.succeeded","data":{"order_id":"<ORDER_UUID>","amount":25000}}'
SIG=$(printf "%s.%s" "$TS" "$BODY" | openssl dgst -sha256 -hmac "whsec_aiopen_r2_test" | awk '{print $2}')

curl -X POST http://localhost:5000/api/payments/webhook \
  -H "Content-Type: application/json" \
  -H "X-Signature: t=${TS},v1=${SIG}" \
  -d "$BODY"
```

### Live Tracking SSE Events (`GET /api/orders/:id/track`)
- Connect with `Authorization: Bearer <token>` or single-use `?ticket=<opaque>` from `POST /api/v1/tracking/orders/:orderId/stream-ticket`.
- Supports `Last-Event-ID` header for gap-free reconnects (50-event Redis replay buffer).
- Emits `tracking.snapshot`, `delivery.status_changed`, `rider.location_updated`, and `tracking.completed` (auto-closes on terminal status).

---

## Testing & Simulator

```bash
# Unit tests (no DB/Redis required) — 26 suites / 148 tests
npm test -- tests/unit

# Full unit + integration + concurrency suite (stop dev server first) — 41 suites / 242 tests
npm test

# G2 simulator: 200 orders, 100 moving riders over 120s
BASE_URL=http://localhost:5000 PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test npm run simulate

# Eval stress mode: 300 orders, 100 moving riders over 120s
npm run simulate -- --orders 300 --riders 100 --duration 120
```

---

## Project Documentation
- **[ARCHITECTURE.md](ARCHITECTURE.md)** — Full design doc, ER diagram, state machine, concurrency proofs, Redis keyspace, Lua script, ETA math, batching/surge scoring, scaling analysis, and walkthrough Q&A.
- **`/docs`** — Live interactive OpenAPI 3.0.3 Swagger UI.
- **`/docs/openapi.json`** — Raw OpenAPI JSON specification.
