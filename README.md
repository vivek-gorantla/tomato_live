# Tomato Live — Order Dispatch & Live Tracking Backend

Production-grade backend for real-time food delivery dispatch, rider location ingestion, live SSE tracking with dynamic ETA, signed idempotent payment webhooks, route-aware 2-order batching, surge-aware zone assignment, and grounded AI support with delay intelligence.

Interactive OpenAPI docs are served at **`/docs`** (raw JSON at **`/docs/openapi.json`**).

---

## Architecture

```mermaid
flowchart LR
    Client[Customer / Restaurant / Rider] --> API[Express 5 API]
    Webhook[Payment Provider] -->|HMAC-SHA256 Raw Body| API

    API --> PG[(PostgreSQL + Prisma 7)]
    API --> Redis[(Redis: GEO, Heartbeat, Pub/Sub, Tickets)]
    API --> Outbox[Outbox Table]

    Outbox -->|FOR UPDATE SKIP LOCKED| OutboxWorker[Outbox Worker]
    OutboxWorker --> BullMQ[BullMQ: dispatch & offer-expiry queues]
    BullMQ --> DispatchWorker[Dispatch Worker]
    BullMQ --> ExpiryWorker[Offer Expiry Worker]
    Reconcile[Reconciliation Sweep] --> BullMQ

    DispatchWorker -->|Surge + Batching| Redis
    DispatchWorker -->|Row Locks + CAS| PG

    API -->|POST /location Lua| Redis
    Redis -->|Pub/Sub Fan-out| SSE[SSE Tracking Hub]
    SSE -->|Live Location & ETA| Client
    API -->|Tool Calls| AI[AI Support & Delay Classifier]
```

**Core Modules** (`src/modules/`):
- `auth`: JWT access + rotating refresh sessions, bcrypt, role-based authorization (`CUSTOMER`, `RESTAURANT`, `RIDER`, `ADMIN`).
- `orders`: Idempotent creation (`Idempotency-Key`), transactional stock decrement, strict state machine with audit history, optimistic CAS updates, and M6 payment-before-confirmation enforcement.
- `payments`: Raw-body HMAC-SHA256 webhook verification (`t=<unix>,v1=<hex>`), replay-window enforcement, DB-level event deduplication, invariant checks, and atomic `PLACED → CONFIRMED` outbox event.
- `riders`: Per-rider `capacity`, online/offline availability, Redis 60s heartbeat TTL.
- `dispatch`: Outbox → BullMQ async dispatch, 30s offer expiry + auto-redispatch, reconciliation sweep, **route-aware 2-order batching**, and **surge-aware dynamic radius expansion**.
- `tracking`: Atomic Lua GPS ingestion (drops stale out-of-order pings, updates Redis GEO + heartbeat + metadata hash), throttled PostgreSQL breadcrumb persistence (15s / 50m), Haversine ETA with road factor & blended sensor speed, Redis Pub/Sub SSE hub with `Last-Event-ID` replay buffer and single-use tickets.
- `support`: Grounded tool-calling AI support assistant (`POST /api/support/ask`) with forced grounding defense-in-depth, plus ops delay classification with deterministic fallback.
- `compat`: Contract compatibility layer mounted at `/api/*` alongside `/api/v1/*`.

---

## Quick Start

### 1. Start PostgreSQL & Redis
```bash
docker compose up -d
```

### 2. Configure Environment
```bash
cp .env.example .env
```
Key variables:
| Variable | Purpose | Eval / Prod Value |
| :--- | :--- | :--- |
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://...` |
| `REDIS_HOST` / `REDIS_PORT` | Redis connection | `localhost` / `6379` |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | Distinct secrets (≥ 32 chars) | Strong random values |
| `PAYMENT_WEBHOOK_SECRET` | HMAC-SHA256 webhook secret (≥ 16 chars) | `whsec_aiopen_r2_test` |
| `PAYMENT_WEBHOOK_TOLERANCE_SECONDS` | Replay window for `t=` header | `300` |
| `ENABLE_EVAL_HOOKS` | Enables `POST /api/eval/actors` | `true` for eval, `false` otherwise |
| `RUN_WORKERS` | Runs BullMQ/outbox/reconcile workers inside `server.ts` | `true` in `Dockerfile` |
| `AZURE_PROJECT_BASEURL` / `AZURE_MODEL_DEPLOYMENT` | AI Support LLM (Microsoft Foundry / Azure OpenAI) | Optional |

### 3. Migrate & Build
```bash
npm install
npm run db:generate
npx prisma migrate deploy
npm run build
```

### 4. Run
- **Single-container (matches `Dockerfile`):**
  ```bash
  RUN_WORKERS=true npm start
  ```
- **Split API + Worker (local dev):**
  ```bash
  npm run dev      # Terminal 1: API
  npm run worker   # Terminal 2: BullMQ + Outbox + Expiry + Reconcile workers
  ```

---

## API Contract (`/api/*`)

| Method | Endpoint | Auth | Notes |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/eval/actors` | Env flag (`ENABLE_EVAL_HOOKS=true`) | Creates riders, restaurants (with default menu item), and customers; seeds Redis GEO & heartbeats |
| `POST` | `/api/orders` | `CUSTOMER` + `Idempotency-Key` | Accepts camelCase or snake_case; returns flat Order JSON (`id`, `status`, `total`) |
| `GET` | `/api/orders/:id` | Owner / Restaurant / Assigned Rider / Admin | Returns Order JSON (`id`, `status`, `total`) |
| `POST` | `/api/orders/:id/status` | Role & ownership checked | Maps `ACCEPTED`, `READY`, `PICKED_UP`, `DELIVERED`, `CANCELLED`, `REJECTED`; enforces payment before `ACCEPTED` (`402`) |
| `POST` | `/api/riders/:id/location` | `RIDER` / `ADMIN` | Accepts `lat`/`lng` or `latitude`/`longitude`; atomic Lua GEO + 60s heartbeat update |
| `GET` | `/api/riders/:id/offers` | `RIDER` / `ADMIN` | Returns `{"offers": [{"offer_id", "order_id", "status", "expires_at"}]}` |
| `POST` | `/api/riders/:id/offers/:offerId/accept` | `RIDER` | Atomically assigns order under row locks + CAS |
| `GET` | `/api/orders/:id/track` | Bearer JWT or `?ticket=` | Live SSE stream (`text/event-stream`) with ETA updates |
| `POST` | `/api/payments/webhook` | `X-Signature` HMAC-SHA256 | Raw-body verified `t=<unix>,v1=<hex>`, replay-protected, idempotent |
| `GET` | `/api/dispatch/surge?lat=&lng=` | Authenticated | Live zone demand/supply surge state & recommended radius |
| `POST` | `/api/support/ask` | `CUSTOMER` | Grounded AI support answer using real backend tool calls |
| `GET` | `/docs` | Public | Swagger UI OpenAPI 3.0 documentation |

*(Versioned REST endpoints for auth, restaurants, menus, payments initiation, SSE tickets, location history, and ops delay analytics live under `/api/v1/*`.)*

### Live Tracking SSE Format (`GET /api/orders/:id/track`)
- Connect with `Authorization: Bearer <jwt>` or a single-use ticket from `POST /api/v1/tracking/orders/:orderId/stream-ticket`.
- Supports `Last-Event-ID` header (or `?lastEventId=`) backed by a capped Redis replay buffer (50 events).
- Events emitted:
  - `tracking.snapshot` — initial full state on join or after buffer gap
  - `delivery.status_changed` — order/delivery transition + refreshed ETA
  - `rider.location_updated` — live `{ latitude, longitude, heading, speedMps, eta }`
  - `tracking.completed` — terminal status (`DELIVERED` / `CANCELLED` / `REJECTED`), stream closes cleanly

---

## Bonus Features Implemented (+30)

1. **Route-Aware 2-Order Batching** (`src/modules/dispatch/batching.service.ts`)
   - Scores riders already holding 1 active order using Haversine pickup proximity (`≤ 2.0 km`), dropoff proximity (`≤ 3.5 km`), and worst-case added detour across feasible stop sequences (`≤ 2.5 km`).
   - Rewards same-restaurant pickups and rejects incompatible detours unless no idle rider is available.
2. **Surge-Aware Assignment** (`src/modules/dispatch/surge.service.ts`)
   - Computes real-time demand (`READY_FOR_PICKUP` unassigned orders) ÷ supply (active Redis-heartbeat riders).
   - Expands search radius and batch detour tolerance dynamically:
     - `NORMAL`: `1.0x`, `5 km`
     - `ELEVATED` (ratio ≥ `1.0`): `1.25x`, `7 km`
     - `HIGH` (ratio ≥ `1.5`): `1.5x`, `9 km`
     - `CRITICAL` (ratio ≥ `2.5` or `supply = 0`): `2.0x`, `12 km`
3. **Rate Limiting** (`src/middleware/rate-limiter.ts`)
   - Layered limiters for global API, auth, token refresh, SSE tickets, AI support, and per-rider GPS pings (`60/min` per rider). High-frequency rider location pings, webhooks, and eval simulator routes bypass the IP-wide cap.

---

## Walkthrough Notes

1. **How double assignment is prevented:**
   - Every dispatch & accept transaction locks rows in consistent order (`orders` → `rider_profiles` → `deliveries` `FOR UPDATE`) to prevent deadlocks.
   - Assignment uses an optimistic CAS `UPDATE orders SET "riderId" = $1 WHERE id = $2 AND "riderId" IS NULL AND status = 'READY_FOR_PICKUP'`.
   - PostgreSQL enforces a partial unique index preventing multiple concurrent `PENDING` (and `ACCEPTED`) offers per order.
   - Per-rider `capacity` is re-checked inside the locked transaction before offer creation and before acceptance.

2. **What happens when a rider accepts after the 30s timeout:**
   - `acceptDeliveryOffer` computes `now` *after* acquiring the row locks.
   - If `offer.expiresAt <= now`, it commits `status = EXPIRED` plus a `REDISPATCH_ORDER` outbox event (instead of rolling back), returns `409 OFFER_EXPIRED`, and the async worker immediately offers the order to the next nearest eligible rider.
   - A periodic reconciliation sweep recovers any overdue offers even if a delayed BullMQ job was missed.

3. **How location writes scale (50k orders/day, 5s pings):**
   - Every GPS ping runs a single atomic Redis Lua script (`GEOADD` + `SET EX 60` heartbeat + `HSET` metadata hash) that drops strictly older out-of-order timestamps.
   - PostgreSQL breadcrumb writes are throttled to at most once every 15 seconds or 50 meters moved.
   - Live tracking fans out over Redis Pub/Sub only to orders with active SSE subscribers.

---

## Testing & Simulator

```bash
# Unit tests (no DB/Redis required)
npm test -- tests/unit

# Full test suite (requires Postgres & Redis)
npm test

# G2 simulator: 200 orders, 100 moving riders over 2 minutes
BASE_URL=http://localhost:5000 PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test npm run simulate

# Eval concurrency stress: 300 orders, 100 riders over 2 minutes
npm run simulate -- --orders 300 --riders 100 --duration 120
```
