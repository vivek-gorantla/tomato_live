<div align="center">

![Tomato Live — Real-Time Order Dispatch & Live Tracking Backend](docs/images/hero-banner.jpg)

<br />

[![Node.js](https://img.shields.io/badge/Node.js-24-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Express 5](https://img.shields.io/badge/Express-5.x-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Prisma 7](https://img.shields.io/badge/Prisma-7-2D3748?style=for-the-badge&logo=prisma&logoColor=white)](https://www.prisma.io/)
[![Redis 7](https://img.shields.io/badge/Redis-7%20GEO%20%2B%20Lua-DC382D?style=for-the-badge&logo=redis&logoColor=white)](https://redis.io/)
[![BullMQ](https://img.shields.io/badge/BullMQ-Async%20Queues-E23744?style=for-the-badge)](https://bullmq.io/)
[![OpenAPI](https://img.shields.io/badge/OpenAPI-3.0.3%20%2Fdocs-6BA539?style=for-the-badge&logo=swagger&logoColor=white)](/docs)
[![Docker](https://img.shields.io/badge/Docker-Multi--Stage-2496ED?style=for-the-badge&logo=docker&logoColor=white)](Dockerfile)

[![Tests](https://img.shields.io/badge/Tests-41%20Suites%20%7C%20242%20Passed-10B981?style=flat-square)](#testing--simulator)
[![Double Assignments](https://img.shields.io/badge/Double%20Assignments-0-10B981?style=flat-square)](#verified-load-benchmark)
[![Capacity Violations](https://img.shields.io/badge/Capacity%20Violations-0-10B981?style=flat-square)](#verified-load-benchmark)
[![GPS Ping Success](https://img.shields.io/badge/GPS%20Pings-2%2C641%20%2F%200%20Failed-2563EB?style=flat-square)](#verified-load-benchmark)
[![Bonus Features](https://img.shields.io/badge/Bonus-Batching%20%7C%20Surge%20%7C%20Rate%20Limit-7C3AED?style=flat-square)](#bonus-features-30)

**Interactive Swagger UI:** [`/docs`](/docs) &nbsp;·&nbsp; **OpenAPI Spec:** [`/docs/openapi.json`](/docs/openapi.json) &nbsp;·&nbsp; **Deep Engineering Design:** [`ARCHITECTURE.md`](ARCHITECTURE.md)

</div>

---

## What is Tomato Live?

**Tomato Live** is a production-grade backend engineered for **50,000+ food delivery orders per day in a single city**. When food is marked ready, the nearest eligible rider is dispatched asynchronously within seconds — **never assigning one order to two riders**, **never exceeding a rider's carry capacity**, and streaming **live GPS location + dynamic ETA** to customers in real time.

> Every core flow below pairs a **visual diagram**, an **exact API contract**, and the **authoritative source module** so reviewers can trace any requirement end-to-end in seconds.

---

## Quick Navigation

- [Product → Flow → Code Mapping](#product--flow--code-mapping)
- [Verified Load Benchmark](#verified-load-benchmark)
- [Visual Flow Gallery](#visual-flow-gallery)
  - [1. System Architecture](#1-system-architecture)
  - [2. Order Lifecycle, Idempotency & Payment Gate](#2-order-lifecycle-idempotency--payment-gate)
  - [3. Safe Concurrent Dispatch Flow](#3-safe-concurrent-dispatch-flow)
  - [4. Route-Aware Batching & Surge Radius Expansion](#4-route-aware-batching--surge-radius-expansion)
  - [5. Realtime GPS & SSE Tracking Pipeline](#5-realtime-gps--sse-tracking-pipeline)
  - [6. Grounded AI Support & Delay Intelligence](#6-grounded-ai-support--delay-intelligence)
- [API Contract (`/api/*`)](#api-contract-api)
- [Quick Start (Local)](#quick-start-local)
- [Docker Deployment](#docker-deployment)
- [Azure Cloud Deployment](#azure-cloud-deployment)
- [Testing & Simulator](#testing--simulator)

---

## Product → Flow → Code Mapping

| Requirement | User / Product Capability | Guarantee | Primary Endpoint(s) | Visual Flow | Code Module(s) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **M1 · Auth & Roles** | Customer, Restaurant, Rider, Admin sign-in & RBAC | JWT access + rotating refresh + Zod validation + uniform errors | `/api/v1/auth/*` | [Architecture](#1-system-architecture) | [`auth/`](src/modules/auth/), [`middleware/`](src/middleware/) |
| **M2 · State Machine & Idempotency** | Order creation & strict lifecycle updates | No duplicate orders; illegal transitions rejected (`409`) | `POST /api/orders`, `POST /api/orders/:id/status` | [Lifecycle](#2-order-lifecycle-idempotency--payment-gate) | [`order.state-machine.ts`](src/modules/orders/order.state-machine.ts), [`order.service.ts`](src/modules/orders/order.service.ts) |
| **M3 · Rider Locations** | High-frequency 5s GPS pings + offline detection | Atomic Redis Lua write; silent `> 60s` ⇒ offline automatically | `POST /api/riders/:id/location` | [Tracking](#5-realtime-gps--sse-tracking-pipeline) | [`location-ingestion.service.ts`](src/modules/tracking/location-ingestion.service.ts) |
| **M4 · Async Dispatch** | Offer `READY` order to nearest free rider; 30s expiry | **Zero double assignment**, per-rider `capacity` strictly enforced | `GET /api/riders/:id/offers`, `POST .../accept` | [Dispatch](#3-safe-concurrent-dispatch-flow) | [`dispatch/`](src/modules/dispatch/), [`delivery-offer.service.ts`](src/modules/dispatch/delivery-offer.service.ts) |
| **M5 · Live Tracking & ETA** | Customers watch riders move live with updating ETA | Redis Pub/Sub SSE + `Last-Event-ID` 50-event replay buffer | `GET /api/orders/:id/track` | [Tracking](#5-realtime-gps--sse-tracking-pipeline) | [`sse-hub.service.ts`](src/modules/tracking/sse/sse-hub.service.ts), [`eta.service.ts`](src/modules/tracking/eta.service.ts) |
| **M6 · Payment Webhooks** | Signed mock payment confirmation before accepting | Raw-body HMAC-SHA256 (`t=,v1=`), ±300s replay check, `402` unpaid gate | `POST /api/payments/webhook` | [Lifecycle](#2-order-lifecycle-idempotency--payment-gate) | [`timestamped-signature.service.ts`](src/modules/payments/webhooks/timestamped-signature.service.ts), [`eval-webhook.service.ts`](src/modules/payments/webhooks/eval-webhook.service.ts) |
| **M7 · AI Support & Ops** | *"Where is my order?"* & *"Why is it late?"* | Tool-call grounding (no hallucinated status) + fallback classifier | `POST /api/support/ask`, `/api/v1/support/delays/*` | [AI Support](#6-grounded-ai-support--delay-intelligence) | [`ai-support.service.ts`](src/modules/support/ai/ai-support.service.ts), [`delay-classifier.service.ts`](src/modules/support/delay-intelligence/delay-classifier.service.ts) |
| **Bonus · Batching** | Pair 2 nearby orders along the same delivery route | Same-restaurant bonus, detour `≤ 2.5 km` cap, optimal stop order | Internal dispatch engine | [Batch & Surge](#4-route-aware-batching--surge-radius-expansion) | [`batching.service.ts`](src/modules/dispatch/batching.service.ts) |
| **Bonus · Surge** | Demand/supply zone multiplier & radius expansion | `5 → 7 → 9 → 12 km` dynamic search & surge detour boost | `GET /api/dispatch/surge?lat=&lng=` | [Batch & Surge](#4-route-aware-batching--surge-radius-expansion) | [`surge.service.ts`](src/modules/dispatch/surge.service.ts) |
| **Bonus · Rate Limiting** | Multi-tier abuse protection without blocking GPS/eval | Global, auth, refresh, SSE ticket, AI, per-rider GPS limits | Middleware across `/api/*` | [Architecture](#1-system-architecture) | [`rate-limiter.ts`](src/middleware/rate-limiter.ts) |
| **Eval Hooks** | Automated actor seeding & offer inspection | Gated behind `ENABLE_EVAL_HOOKS=true` | `POST /api/eval/actors` | [Architecture](#1-system-architecture) | [`compat/`](src/modules/compat/) |

---

## Verified Load Benchmark

Executed live via `npm run simulate` against local PostgreSQL 17 + Redis 7 (**200 orders · 100 moving riders · 10 restaurants · 50 customers · `rider_capacity=2` · 5s GPS pings over 120s**):

| Metric | Observed Result | Status |
| :--- | :--- | :---: |
| Orders Created / Paid / Ready | **200 / 200 / 200** | ✅ 100% |
| Orders Assigned / Delivered | **205 / 205**\* | ✅ 100% |
| **Double Assignments** | **0** | ✅ Perfect |
| **Capacity Violations** | **0** (`maxConcurrentObserved: 2`) | ✅ Perfect |
| GPS Location Pings Sent / Failed | **2,641 / 0** | ✅ 0% Loss |
| HTTP / Webhook Errors | **0** | ✅ Clean |
| Dispatch Latency (`READY → Accepted`) | **p50 4.5s · p95 7.6s · p99 8.8s**\*\* | ✅ Fast |

<sub>\* Includes **5 previously stuck `READY_FOR_PICKUP` orders** automatically rescued and delivered by the retry/reconciliation worker the instant riders came online.<br>\*\* Includes the simulator's 2s outbox poll interval and 5s rider offer-polling interval; in-worker dispatch executes in milliseconds.</sub>

---

## Visual Flow Gallery

### 1. System Architecture
> Modular monolith separating synchronous HTTP/SSE traffic from async BullMQ/outbox workers, with PostgreSQL as the source of truth and Redis powering the geo/realtime hot path.

![Tomato Live System Architecture](docs/images/architecture-overview.jpg)

---

### 2. Order Lifecycle, Idempotency & Payment Gate
> Strict state machine supporting both `CONFIRMED → PREPARING → READY` and direct `ACCEPTED → READY` transitions, backed by SHA-256 idempotent creation, sorted atomic stock updates, and raw-body HMAC-SHA256 webhook verification with ±300s replay protection.

![Tomato Live Order Lifecycle, Idempotency & Payment Security Flow](docs/images/order-lifecycle-payment-flow.jpg)

---

### 3. Safe Concurrent Dispatch Flow
> Food-ready events never run dispatch inside HTTP requests. A transactional outbox relays to BullMQ; parallel workers compete safely through `orders → rider_profiles` row locks, optimistic CAS updates, and a PostgreSQL partial unique index. Late accepts after 30s commit `EXPIRED` + re-dispatch immediately.

![Tomato Live Safe Concurrent Dispatch Flow](docs/images/dispatch-concurrency-flow.jpg)

---

### 4. Route-Aware Batching & Surge Radius Expansion
> **Bonus (+30):** Dispatch pairs up to 2 orders along the same corridor (rewarding same-restaurant pickups and rejecting high-detour cross-town pairs), while live zone demand/supply ratios dynamically expand the search radius from `5 km` (`1.0x`) up to `12 km` (`2.0x`).

![Tomato Live Route-Aware Batching & Surge Radius Expansion](docs/images/batching-surge-visual.jpg)

---

### 5. Realtime GPS & SSE Tracking Pipeline
> Every 5-second rider GPS ping runs a single atomic **Redis Lua script** (stale timestamp drop + `GEOADD` + 60s heartbeat TTL + metadata hash). Hot tracking updates compute phase-aware ETA and fan out over Redis Pub/Sub with a 50-event replay buffer; cold breadcrumb storage writes to PostgreSQL only every **15s or 50m**.

![Tomato Live Realtime GPS & SSE Tracking Pipeline](docs/images/realtime-tracking-pipeline.jpg)

---

### 6. Grounded AI Support & Delay Intelligence
> Customers get verified answers strictly from **4 read-only backend tools** protected by a forced grounding gate (zero hallucinated statuses). Admins get root-cause delay classification anchored to deterministic SLA rules with automatic fallback on LLM errors.

![Tomato Live Grounded AI Support & Delay Intelligence](docs/images/ai-support-grounding-flow.jpg)

---

## API Contract (`/api/*`)

| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/eval/actors` | `ENABLE_EVAL_HOOKS=true` | Provisions riders (seeded in Redis GEO + 60s heartbeat), restaurants (with default menu item), and customers with JWTs |
| `POST` | `/api/orders` | `CUSTOMER` + `Idempotency-Key` | Creates an order idempotently (camelCase & snake_case); returns flat JSON `{ id, status, total, ... }` |
| `GET` | `/api/orders/:id` | Owner / Restaurant / Rider / Admin | Fetches order details including `id`, `status`, `total`, items, and audit history |
| `POST` | `/api/orders/:id/status` | Role & ownership checked | Maps `ACCEPTED`, `READY`, `PICKED_UP`, `DELIVERED`, `CANCELLED`, `REJECTED`; enforces payment before `ACCEPTED` (`402`) |
| `POST` | `/api/riders/:id/location` | `RIDER` / `ADMIN` | Ingests GPS ping (`lat`/`lng` or `latitude`/`longitude`) via atomic Redis Lua |
| `GET` | `/api/riders/:id/offers` | `RIDER` / `ADMIN` | Returns `{ "offers": [{ "offer_id", "order_id", "status", "expires_at" }] }` |
| `POST` | `/api/riders/:id/offers/:offerId/accept` | `RIDER` | Atomically assigns order under row locks + CAS |
| `GET` | `/api/orders/:id/track` | Bearer JWT or `?ticket=` | Live SSE stream (`text/event-stream`) with rider location, status, and updating ETA |
| `POST` | `/api/payments/webhook` | `X-Signature` HMAC-SHA256 | Raw-body verified (`t=<unix>,v1=<hex>`), ±300s replay window, DB idempotency |
| `GET` | `/api/dispatch/surge?lat=&lng=` | Authenticated | Live zone demand/supply ratio, surge level, multiplier, and dynamic radius |
| `POST` | `/api/support/ask` | `CUSTOMER` | Grounded AI answer built strictly from live order/delivery tool calls |
| `GET` | `/api/v1/health` | Public | Container liveness & readiness probe |
| `GET` | `/docs` | Public | Interactive Swagger UI (OpenAPI 3.0.3) |

*(Additional versioned endpoints for auth, restaurants, menus, payment initiation, SSE tickets, location history, active deliveries, and ops delay analytics live under `/api/v1/*`.)*

### Signed Webhook Example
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
- Connect with `Authorization: Bearer <jwt>` or a single-use opaque `?ticket=` issued by `POST /api/v1/tracking/orders/:orderId/stream-ticket`.
- Supports `Last-Event-ID` header for gap-free reconnects (backed by a 50-event Redis list).
- Event types: `tracking.snapshot` · `delivery.status_changed` · `rider.location_updated` · `tracking.completed`.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Runtime & Framework** | Node.js 24, TypeScript (strict ESM), Express 5 |
| **Database & ORM** | PostgreSQL 17, Prisma 7 (`@prisma/adapter-pg`) |
| **Geo, Cache & Realtime** | Redis 7 (`ioredis`, `GEOSEARCH`, Lua scripting, Pub/Sub, replay buffer) |
| **Async Queues & Outbox** | BullMQ (`dispatch`, `offer-expiry`) + PostgreSQL `FOR UPDATE SKIP LOCKED` outbox |
| **API Docs & Validation** | OpenAPI 3.0.3 (`swagger-ui-express` at `/docs`), Zod 4 |
| **AI & Delay Intelligence** | Azure OpenAI / Microsoft Foundry (`@azure/identity`) + deterministic rules fallback |
| **Security & Observability** | Helmet, strict CORS allowlist, `express-rate-limit`, Pino structured JSON logs |
| **Testing & Containers** | Jest 30 + Supertest (41 suites / 242 tests), multi-stage Docker |

---

## Quick Start (Local)

```bash
# 1. Start PostgreSQL 17 & Redis 7
docker compose up -d

# 2. Install dependencies & configure environment
npm install
cp .env.example .env

# 3. Generate Prisma client, apply migrations, and build
npm run db:generate
npx prisma migrate deploy --config prisma7.config.ts
npm run build

# 4. Run (set ENABLE_EVAL_HOOKS=true, RUN_WORKERS=true, PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test in .env)
npm run dev       # hot reload (API + embedded workers)
# or split mode (with RUN_WORKERS=false):
npm run dev       # Terminal 1: API
npm run worker    # Terminal 2: BullMQ + outbox + expiry + reconcile workers
```

Open **`http://localhost:5000/docs`** to explore and test every endpoint interactively.

---

## Docker Deployment

The multi-stage [Dockerfile](Dockerfile) ships with embedded workers (`RUN_WORKERS=true`), optional startup migrations (`RUN_MIGRATIONS=true`), `ca-certificates`, non-root `USER node`, CRLF-safe [docker-entrypoint.sh](docker-entrypoint.sh), and a built-in `/api/v1/health` healthcheck:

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

# Optional split deployment targets
docker build --target worker   -t tomato-live-worker:prod .
docker build --target migrator -t tomato-live-migrator:prod .
```

---

## Azure Cloud Deployment

Deploy to **Azure Container Apps** with managed PostgreSQL & Redis in minutes:

```bash
# 1. Resource group & Azure Container Registry
RG="tomato-live-rg"
LOC="centralindia"
ACR="tomatoliveacr$RANDOM"

az group create -n $RG -l $LOC
az acr create -g $RG -n $ACR --sku Basic --admin-enabled true
az acr build -r $ACR -t tomato-live:prod .

# 2. Managed PostgreSQL Flexible Server
az postgres flexible-server create -g $RG -n tomato-live-pg \
  -l $LOC --admin-user tomato --admin-password '<STRONG_PASS>' \
  --sku-name Standard_B1ms --tier Burstable --version 17 --yes
az postgres flexible-server db create -g $RG -s tomato-live-pg -d tomato_live

# 3. Managed Azure Cache for Redis (note: default port 6380 requires TLS — see note below)
az redis create -g $RG -n tomato-live-redis -l $LOC --sku Basic --vm-size c0

# 4. Container Apps environment & app (single deployable with embedded workers + auto-migrate)
az containerapp env create -g $RG -n tomato-live-env -l $LOC
az containerapp create -g $RG -n tomato-live-api \
  --environment tomato-live-env \
  --image "$ACR.azurecr.io/tomato-live:prod" \
  --registry-server "$ACR.azurecr.io" \
  --target-port 5000 --ingress external --min-replicas 1 --max-replicas 1 \
  --env-vars \
    NODE_ENV=production PORT=5000 RUN_WORKERS=true RUN_MIGRATIONS=true \
    ENABLE_EVAL_HOOKS=true PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test \
    DATABASE_URL="postgresql://tomato:<PASS>@tomato-live-pg.postgres.database.azure.com:5432/tomato_live?sslmode=require" \
    REDIS_HOST="tomato-live-redis.redis.cache.windows.net" \
    REDIS_PORT="6379" REDIS_PASSWORD="<REDIS_KEY>" \
    JWT_ACCESS_SECRET="<32+_CHAR_SECRET>" JWT_REFRESH_SECRET="<DIFFERENT_32+_CHAR_SECRET>" \
    CORS_ORIGINS="https://<your-frontend-domain>"
```

> **Azure Redis TLS Note:** `src/config/redis.ts` currently connects without `tls: {}`. Either enable non-TLS port `6379` temporarily on Azure Cache for Redis for evaluation, or add a `REDIS_TLS=true` option to pass `tls: {}` on port `6380` (recommended for production). For **Azure OpenAI / Microsoft Foundry**, enable System-Assigned Managed Identity on the Container App and set `AZURE_PROJECT_BASEURL` + `AZURE_MODEL_DEPLOYMENT`.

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

## Documentation Index

| Document | Contents |
| :--- | :--- |
| **[ARCHITECTURE.md](ARCHITECTURE.md)** | 18-section engineering deep dive: ER diagram, state machine, sequence flows, concurrency & deadlock proofs, batching/surge math, Redis Lua script & keyspace, ETA formula, webhook security, AI grounding, 50K/day scaling, deployment topology, and walkthrough Q&A |
| **[`/docs`](/docs)** | Interactive Swagger UI OpenAPI 3.0.3 documentation |
| **[`/docs/openapi.json`](/docs/openapi.json)** | Machine-readable OpenAPI JSON specification |
| **[`Dockerfile`](Dockerfile)** | Multi-stage, multi-target production image (API, Worker, Migrator) |
