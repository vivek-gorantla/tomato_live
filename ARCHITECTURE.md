# Tomato Live — Architecture & Engineering Design

This document describes the system architecture, data model, concurrency guarantees, real-time tracking pipeline, batching/surge algorithms, payment security model, AI support grounding, and scaling strategy for **Tomato Live** (designed for 50,000+ orders/day in a single metropolitan city).

---

## Table of Contents

1. [System Overview](#1-system-overview)
2. [Module Layout](#2-module-layout)
3. [Data Model & ER Diagram](#3-data-model--er-diagram)
4. [Order State Machine & Idempotency](#4-order-state-machine--idempotency)
5. [Transactional Outbox & Async Dispatch](#5-transactional-outbox--async-dispatch)
6. [Concurrency Guarantees & Deadlock Prevention](#6-concurrency-guarantees--deadlock-prevention)
7. [Route-Aware 2-Order Batching (Bonus)](#7-route-aware-2-order-batching-bonus)
8. [Surge-Aware Assignment (Bonus)](#8-surge-aware-assignment-bonus)
9. [Rider Location Ingestion & Offline Detection](#9-rider-location-ingestion--offline-detection)
10. [Real-Time SSE Tracking & ETA Calculation](#10-real-time-sse-tracking--eta-calculation)
11. [Payment Webhook Security & Replay Protection](#11-payment-webhook-security--replay-protection)
12. [AI Support & Delay Intelligence](#12-ai-support--delay-intelligence)
13. [Redis Keyspace Reference](#13-redis-keyspace-reference)
14. [Rate Limiting & Security Controls](#14-rate-limiting--security-controls)
15. [Scaling Analysis (50,000 Orders/Day)](#15-scaling-analysis-50000-ordersday)
16. [Deployment Topologies](#16-deployment-topologies)
17. [Walkthrough Q&A](#17-walkthrough-qa)

---

## 1. System Overview

![Tomato Live System Architecture](docs/images/architecture-overview.jpg)

Tomato Live is a **modular monolith** built on **Node.js 24, Express 5, TypeScript, Prisma 7 (PostgreSQL 17), Redis 7, and BullMQ**. It separates synchronous HTTP API requests from asynchronous dispatch, offer expiry, outbox relay, and reconciliation work.

```mermaid
flowchart TB
    subgraph Clients["Clients & External Providers"]
        C["Customer App"]
        R["Restaurant Panel"]
        D["Rider App (5s GPS Pings)"]
        P["Payment Provider (HMAC-SHA256)"]
    end

    subgraph Edge["Express 5 API (src/app.ts)"]
        SEC["Helmet + CORS + Request Logger + Rate Limiters"]
        WH["Raw-Body Webhook Router (/api/payments/webhook)"]
        API["Contract Routes (/api/*) & Versioned API (/api/v1/*)"]
        SSE["SSE Tracking Hub (/api/orders/:id/track)"]
        DOCS["OpenAPI 3.0.3 Swagger UI (/docs)"]
    end

    subgraph Data["Persistence & Messaging"]
        PG[("PostgreSQL 17 + Prisma 7")]
        RD[("Redis 7 (GEO, TTL, Pub/Sub, Replay)")]
        Q["BullMQ Queues (dispatch, offer-expiry)"]
    end

    subgraph Workers["Async Workers (RUN_WORKERS=true or standalone)"]
        OW["Outbox Worker (FOR UPDATE SKIP LOCKED)"]
        DW["Dispatch Worker (concurrency: 5)"]
        EW["Offer Expiry Worker"]
        RW["Reconciliation Sweep (15s interval)"]
    end

    subgraph AI["AI Layer"]
        AOAI["Azure OpenAI / Microsoft Foundry"]
        FB["Deterministic Delay Rules Fallback"]
    end

    C & R & D --> SEC
    P --> WH
    SEC --> API & SSE & DOCS
    WH --> PG
    API --> PG & RD
    API --> AOAI & FB
    OW --> PG & Q
    Q --> DW & EW
    DW & EW & RW --> PG & RD
    RD -->|Pub/Sub| SSE
```

### Core Architectural Principles
- **Zero dispatch inside HTTP requests:** Marking an order `READY` only updates PostgreSQL and writes an `OutboxEvent` inside one ACID transaction.
- **Database as source of truth, Redis as hot path:** Rider positions, heartbeats, Pub/Sub fan-out, and event replay live in Redis; assignment truth, stock, payments, idempotency, and audit trails live in PostgreSQL.
- **Consistent lock ordering + CAS + unique indexes:** Defense-in-depth guarantees zero double assignment and zero capacity overflow even across parallel workers.
- **Single deployable or split deployment:** The same Docker image supports embedded workers (`RUN_WORKERS=true`, default) or split API/worker containers (`--target worker`).

---

## 2. Module Layout

```text
src/
├── app.ts                          # Express pipeline, raw webhooks before express.json(), /docs, routers
├── server.ts                       # Bootstraps PG, Redis, optional embedded workers, graceful shutdown
├── config/                         # Zod-validated env, Prisma, Redis, BullMQ, Pino logger
├── docs/openapi.ts                 # OpenAPI 3.0.3 specification served at /docs & /docs/openapi.json
├── lib/                            # JWT signing/verification, bcrypt password hashing
├── middleware/                     # authenticate, authorize, rate-limiter, request-logger, error-handler
├── routes/health.routes.ts         # Liveness/readiness endpoint (/api/v1/health)
├── workers/
│   ├── runner.ts                   # Shared startDispatchWorkers() lifecycle manager
│   └── index.ts                    # Standalone worker entrypoint (npm run worker)
└── modules/
    ├── auth/                       # Register, login, rotating refresh sessions, reuse detection
    ├── restaurants/ & menu/        # Restaurant management, categories, items, Redis menu caching
    ├── orders/                     # Idempotent creation, state machine, stock CAS, outbox emission
    ├── payments/                   # Initiation, mock simulation, /v1 & /api raw-body HMAC webhooks
    ├── riders/                     # Profile, per-rider capacity, availability, 60s heartbeat
    ├── dispatch/
    │   ├── dispatch.service.ts     # Redis GEOSEARCH, heartbeat filter, availability & capacity filter
    │   ├── batching.service.ts     # Route-aware 2-order Haversine batch scorer & stop sequencing
    │   ├── surge.service.ts        # Live demand/supply zone classifier & dynamic radius expansion
    │   ├── dispatch.engine.ts      # Orchestrates surge -> discovery -> batching -> offer creation
    │   ├── delivery-offer.service.ts # Locked offer create / accept / reject / expire transactions
    │   ├── queues/                 # BullMQ dispatch & offer-expiry queues
    │   └── workers/                # outbox, dispatch, expiry, reconcile workers
    ├── tracking/
    │   ├── location-ingestion.service.ts # Atomic Lua GPS write + throttled PG breadcrumbs
    │   ├── eta.service.ts          # Haversine + urban road factor + blended sensor speed ETA
    │   ├── delivery.service.ts     # Delivery lifecycle sync & rider release on completion
    │   └── sse/                    # SseHub (Redis Pub/Sub + replay buffer) & single-use SSE tickets
    ├── support/
    │   ├── ai/                     # Tool-calling loop with forced grounding & Azure OpenAI provider
    │   ├── tools/                  # Read-only order & delivery data tools scoped to authenticated user
    │   └── delay-intelligence/     # SLA rules + AI delay reason classifier + deterministic fallback
    └── compat/                     # /api/* contract layer & env-gated POST /api/eval/actors
```

---

## 3. Data Model & ER Diagram

Defined in [prisma/schema.prisma](prisma/schema.prisma) (10 versioned SQL migrations in `prisma/migrations/`).

```mermaid
erDiagram
    User ||--o{ RefreshSession : "has"
    User ||--o| RiderProfile : "has"
    User ||--o{ Restaurant : "owns"
    User ||--o{ Order : "places (customer)"
    User ||--o{ Order : "delivers (rider)"
    User ||--o{ IdempotencyRecord : "owns"

    Restaurant ||--o{ MenuCategory : "contains"
    MenuCategory ||--o{ MenuItem : "contains"
    Restaurant ||--o{ Order : "receives"

    Order ||--|{ OrderItem : "contains"
    Order ||--o{ OrderStatusHistory : "audits"
    Order ||--o| IdempotencyRecord : "deduplicates"
    Order ||--o{ DeliveryOffer : "offered via"
    Order ||--o| Delivery : "tracked by"
    Order ||--o{ Payment : "paid via"
    Order ||--o| OrderDelayAnalysis : "analyzed by"

    RiderProfile ||--o{ Delivery : "executes"
    Delivery ||--o{ DeliveryLocationPoint : "breadcrumbs"
    Payment ||--o{ PaymentWebhookEvent : "updates"

    OutboxEvent {
        uuid id PK
        string eventType
        uuid aggregateId
        json payload
        OutboxStatus status
        int attempts
        datetime availableAt
    }
```

### Key Database-Level Invariants
| Constraint | Purpose |
| :--- | :--- |
| `UNIQUE (customerId, idempotencyKey)` on `idempotency_records` | Guarantees exactly-once order creation even under concurrent duplicate requests |
| Partial unique index on `delivery_offers(orderId)` where `status = 'PENDING'` | Prevents two concurrent pending offers for the same order at the storage layer |
| `UNIQUE (orderId)` on `deliveries` | Guarantees at most one delivery record per order |
| `UNIQUE (provider, providerEventId)` on `payment_webhook_events` | Guarantees idempotent payment webhook ingestion across retries/replays |
| `UNIQUE (orderId, attemptNumber)` on `payments` | Prevents duplicate payment attempt numbering |
| `CHECK (capacity >= 1)` on `rider_profiles` | Enforces valid per-rider delivery capacity |
| `CHECK (delayMinutes >= 0)` & `CHECK (confidence BETWEEN 0 AND 1)` on `order_delay_analyses` | Prevents invalid delay analytics rows |

---

## 4. Order State Machine & Idempotency

Defined declaratively in [order.state-machine.ts](src/modules/orders/order.state-machine.ts).

```mermaid
stateDiagram-v2
    [*] --> PLACED : POST /api/orders (Idempotency-Key)
    PLACED --> CONFIRMED : Payment Webhook SUCCEEDED (or ACCEPTED w/ payment)
    PLACED --> REJECTED : Restaurant / Admin
    PLACED --> CANCELLED : Customer / Admin

    CONFIRMED --> PREPARING : Restaurant / Admin
    CONFIRMED --> READY_FOR_PICKUP : Restaurant / Admin (direct READY alias)
    CONFIRMED --> CANCELLED : Customer / Restaurant / Admin

    PREPARING --> READY_FOR_PICKUP : Restaurant / Admin

    READY_FOR_PICKUP --> OUT_FOR_DELIVERY : Assigned Rider / Admin (PICKED_UP alias)
    OUT_FOR_DELIVERY --> DELIVERED : Assigned Rider / Admin

    DELIVERED --> [*]
    CANCELLED --> [*]
    REJECTED --> [*]
```

### Status Alias Mapping (`/api/orders/:id/status`)
| External Contract Alias | Internal Prisma Enum |
| :--- | :--- |
| `ACCEPTED` | `CONFIRMED` |
| `READY` | `READY_FOR_PICKUP` |
| `PICKED_UP` | `OUT_FOR_DELIVERY` |
| `DELIVERED` | `DELIVERED` |
| `CANCELLED` | `CANCELLED` |
| `REJECTED` | `REJECTED` |

### Role & Ownership Enforcement
- **Customer:** Can cancel own `PLACED` / `CONFIRMED` order; cannot accept, prepare, pick up, or deliver.
- **Restaurant Owner:** Can transition only orders belonging to restaurants they own.
- **Assigned Rider:** Can transition only their assigned order (`READY_FOR_PICKUP → OUT_FOR_DELIVERY → DELIVERED`).
- **Admin:** Bypasses ownership checks, but **still must obey legal state transitions**.
- **M6 Payment Gate:** On `POST /api/orders/:id/status`, transitioning `PLACED → CONFIRMED` (`ACCEPTED`) queries `payments` inside the transaction and rejects unpaid orders with **`402 PAYMENT_REQUIRED`**.

### Order Creation Idempotency Flow
1. Request requires `Idempotency-Key` header (printable ASCII, 1–128 chars).
2. Canonical SHA-256 `requestHash` is computed from restaurant ID, sorted/merged items, address, coordinates, and notes.
3. Fast-path read checks existing `idempotency_records`.
4. Inside a single PostgreSQL transaction:
   - Insert `idempotency_records` (`PROCESSING`) — concurrent duplicates block on the unique index until commit/rollback.
   - Validate restaurant is active & menu items exist (never trusting client prices).
   - Atomically decrement finite stock in **sorted `menuItemId` order** (deadlock-free, prevents overselling).
   - Create `Order`, `OrderItem` snapshots, and initial `OrderStatusHistory`.
   - Update `idempotency_records` to `COMPLETED` with exact serialized HTTP response body.
5. Replayed matching payload returns stored response with `Idempotency-Replayed: true`; reused key with different payload returns `409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`.

---

## 5. Transactional Outbox & Async Dispatch

![Tomato Live Safe Concurrent Dispatch Flow](docs/images/dispatch-concurrency-flow.jpg)

```mermaid
sequenceDiagram
    participant R as Restaurant
    participant API as Express API
    participant PG as PostgreSQL
    participant OW as Outbox Worker
    participant BQ as BullMQ Queues
    participant DW as Dispatch Worker
    participant EW as Expiry Worker
    participant RD as Redis
    participant D as Rider App

    R->>API: POST /api/orders/:id/status { status: "READY" }
    API->>PG: TX: CAS order->READY_FOR_PICKUP + INSERT OutboxEvent
    API-->>R: 200 OK (immediate, no dispatch in HTTP)

    OW->>PG: SELECT ... FOR UPDATE SKIP LOCKED (lease 30s)
    OW->>BQ: enqueueDispatchOrder(orderId)
    BQ->>DW: Process dispatch job
    DW->>PG: computeZoneSurge (demand READY unassigned)
    DW->>RD: GEOSEARCH (5km-12km) + heartbeat pipeline
    DW->>PG: Filter available, per-rider capacity, active routes
    DW->>DW: Rank via route-aware 2-order batching
    DW->>PG: TX: lock order->rider_profile, INSERT DeliveryOffer (30s) + OFFER_CREATED outbox
    OW->>BQ: enqueueOfferExpiry(offerId, delay=30s)

    alt Rider accepts before 30s
        D->>API: POST /api/riders/:id/offers/:offerId/accept
        API->>PG: TX: lock order->rider_profile, verify expiresAt > NOW(), CAS order.riderId=rider
        API->>PG: Ensure Delivery=ASSIGNED, rider.status=ON_DELIVERY
        API->>RD: SADD tracking:rider:active-orders:{profileId} orderId
        API-->>D: 200 OK { offer_id, order_id, status: "ACCEPTED" }
    else Rider accepts after 30s timeout
        D->>API: POST /api/riders/:id/offers/:offerId/accept
        API->>PG: TX: lock order->rider_profile, expiresAt <= NOW() -> commit EXPIRED + REDISPATCH_ORDER outbox
        API-->>D: 409 OFFER_EXPIRED
        OW->>BQ: Re-enqueue dispatch (skips previously offered riders)
    else Offer expires silently
        BQ->>EW: Fire delayed expiry job
        EW->>PG: TX: CAS PENDING->EXPIRED + REDISPATCH_ORDER outbox
        OW->>BQ: Re-enqueue dispatch to next nearest rider
    end
```

### Recovery & Resilience
- **Outbox Worker** (`outbox.worker.ts`): Uses `FOR UPDATE SKIP LOCKED` with a 30-second lease bump so multiple workers never double-publish. Exponential retry up to 10 attempts.
- **No-Rider Backoff** (`dispatch.worker.ts`): Re-queues with exponential backoff (`15s → 60s`) up to 10 immediate attempts; leaves order `READY_FOR_PICKUP` for reconciliation.
- **Reconciliation Sweep** (`reconcile.worker.ts`): Runs every 15s to expire any overdue `PENDING` offers whose delayed job was missed and re-queue any unassigned `READY_FOR_PICKUP` orders with no active offer or pending outbox/BullMQ job.

---

## 6. Concurrency Guarantees & Deadlock Prevention

| Hazard | Defense |
| :--- | :--- |
| **Two riders assigned to one order** | Row lock (`orders FOR UPDATE`) + CAS (`WHERE id = $1 AND "riderId" IS NULL AND status = 'READY_FOR_PICKUP'`) + partial unique index on pending offers |
| **Rider exceeding capacity** | Per-rider `capacity` column (`CHECK >= 1`) re-counted inside the locked transaction both when creating an offer and when accepting it |
| **Deadlock between dispatch/accept/cancel/delivery** | Strict canonical lock order everywhere: **`orders` → `rider_profiles` → `deliveries`** (and **`orders` → `payments`** for webhooks) |
| **Late accept racing with 30s expiry worker** | Both acquire identical row locks; winner commits cleanly, `now` is computed *after* acquiring locks, and loser returns `409 OFFER_EXPIRED` |
| **Overselling menu stock under parallel orders** | Atomic conditional SQL `UPDATE` in ascending `menuItemId` order inside order creation transaction |
| **Double restock on concurrent cancel/reject** | Optimistic CAS on `orders.status` ensures only one transition enters stock restoration |

---

## 7. Route-Aware 2-Order Batching (Bonus)

Implemented in [batching.service.ts](src/modules/dispatch/batching.service.ts).

When a rider already holds **1 active order** and has remaining capacity (`capacity > activeOrderCount`), dispatch evaluates whether pairing the new order keeps the route efficient:

1. **Pickup proximity check** (if order 1 is not yet `OUT_FOR_DELIVERY`):
   `haversine(pickup1, pickup2) <= 2.0 km + 0.5 * extraDetourKm`
2. **Dropoff proximity check:**
   `haversine(dropoff1, dropoff2) <= 3.5 km + extraDetourKm`
3. **Optimal stop-sequence search:**
   - If order 1 not yet picked up: compares `P1 → P2 → D1 → D2` vs `P1 → P2 → D2 → D1`.
   - If order 1 already `OUT_FOR_DELIVERY`: compares `P2 → D1 → D2` vs `P2 → D2 → D1`.
4. **Worst-case detour cap:**
   `max(addedTotalDetourKm, addedExistingCustomerDetourKm) <= 2.5 km + extraDetourKm`
5. **Composite ranking score:**
   $$\text{scoreKm} = \max\Big(0,\; d_{\text{rider} \to \text{pickup}} + 0.4_{\text{busy}} + 0.75 \cdot d_{\text{detour}} - 0.6_{\text{sameRestaurant}}\Big)$$

- A nearby **same-restaurant** batch along the same corridor naturally outranks a far idle rider.
- Incompatible cross-town detours are filtered out whenever idle/compatible riders exist.
- If dropoff coordinates are omitted (e.g., minimal eval payload), batching degrades gracefully to pickup-proximity/capacity checks.

---

## 8. Surge-Aware Assignment (Bonus)

Implemented in [surge.service.ts](src/modules/dispatch/surge.service.ts).

For every dispatch (and on demand via `GET /api/dispatch/surge?lat=&lng=`), the engine computes real-time zone demand vs. active supply:

- **Demand:** Unassigned `READY_FOR_PICKUP` orders whose restaurant lies inside the base bounding box (`5 km`).
- **Supply:** Riders returned by Redis `GEOSEARCH` who also have an active 60-second heartbeat key.

| Surge Level | Demand / Supply Ratio | Multiplier | Search Radius | Extra Batch Detour Tolerance |
| :--- | :--- | :--- | :--- | :--- |
| `NORMAL` | `< 1.0` | `1.0x` | `5 km` | `+0.0 km` |
| `ELEVATED` | `>= 1.0` | `1.25x` | `7 km` | `+0.5 km` |
| `HIGH` | `>= 1.5` | `1.5x` | `9 km` | `+1.0 km` |
| `CRITICAL` | `>= 2.5` or `supply = 0 & demand > 0` | `2.0x` | `12 km` | `+1.5 km` |

---

## 9. Rider Location Ingestion & Offline Detection

![Tomato Live Realtime GPS and SSE Tracking Pipeline](docs/images/realtime-tracking-pipeline.jpg)

Implemented in [location-ingestion.service.ts](src/modules/tracking/location-ingestion.service.ts).

Every GPS ping (`POST /api/riders/:id/location` or `PATCH /api/v1/riders/location`) executes a **single atomic Redis Lua script**:

```lua
local incomingTs = tonumber(ARGV[1])
local storedTs = tonumber(redis.call("HGET", metaKey, "updatedAt") or "0")

if incomingTs < storedTs then
    return 0 -- Drop strictly older out-of-order GPS packet
end

redis.call("GEOADD", geoKey, lng, lat, riderProfileId)
redis.call("SET", heartbeatKey, nowMs, "EX", hbTtl) -- 60s offline TTL
redis.call("HSET", metaKey, "latitude", lat, "longitude", lng,
    "heading", heading, "speedMps", speedMps, "accuracyM", accuracyM,
    "updatedAt", tostring(incomingTs))
redis.call("EXPIRE", metaKey, metaTtl)
return 1
```

### Design Details
- **Clock skew protection:** Future timestamps skewed beyond `30s` are clamped to server `now` so one buggy phone clock cannot permanently freeze future updates.
- **Automatic 60s offline detection:** No cron sweeper required. If a rider is silent for 60 seconds, `riders:heartbeat:{riderProfileId}` expires automatically in Redis and dispatch immediately excludes them.
- **Throttled PostgreSQL breadcrumbs:** Historical points are inserted into `delivery_location_points` **only** when `>= 15 seconds` have elapsed **or** the rider moved `>= 50 meters` — cutting PG write volume by 3×–10× while preserving full route replay.

---

## 10. Real-Time SSE Tracking & ETA Calculation

Implemented in [sse-hub.service.ts](src/modules/tracking/sse/sse-hub.service.ts) and [eta.service.ts](src/modules/tracking/eta.service.ts).

### SSE Connection & Replay Flow
- Authenticate via `Authorization: Bearer <token>` **or** single-use opaque `?ticket=<id>` (60s TTL, issued by `POST /api/v1/tracking/orders/:orderId/stream-ticket` so browsers using `EventSource` never expose JWTs in URLs).
- **Zero-drop subscription order:** Server subscribes to Redis Pub/Sub channel `tracking:channel:order:{orderId}` *before* reading the initial snapshot.
- **Sequence IDs & Replay Buffer:** Every event gets a monotonically increasing Redis `INCR` sequence ID and is stored in a capped 50-event Redis list (30 min TTL). Reconnecting clients send `Last-Event-ID` to receive missed frames seamlessly; gaps trigger a fresh `tracking.snapshot`.
- **Keep-alive & Limits:** Sends `: keep-alive` comments every `20s`. Enforces max `5` concurrent streams per user and `20` per order.
- **Events:** `tracking.snapshot`, `delivery.status_changed`, `rider.location_updated`, `tracking.completed` (auto-closes stream on terminal status).

### ETA Model
- Uses **Haversine great-circle distance** multiplied by urban road factor **`1.35`**.
- **Blended effective speed:**
  $$v_{\text{eff}} = \max\Big(10,\; 0.35 \cdot v_{\text{sensor,km/h}} + 0.65 \cdot 22\Big)$$
  (sensor speeds outside `[1.5, 18] m/s` fall back to `22 km/h` city default).
- **Phase-aware buffers:**
  - `ASSIGNED` (`TO_RESTAURANT`): `+4 min` pickup handover buffer.
  - `ARRIVED_AT_RESTAURANT`: restaurant→customer estimate `+5 min` wait buffer.
  - `PICKED_UP` (`TO_CUSTOMER`): `+2 min` dropoff buffer when remaining distance `> 0.2 km`.
  - `DELIVERED`: `0 min` / `0 km`.

---

## 11. Payment Webhook Security & Replay Protection

Two raw-body webhook routes are mounted **before `express.json()`** in [app.ts](src/app.ts) to guarantee byte-exact signature verification:

| Endpoint | Header Format | Body Format |
| :--- | :--- | :--- |
| `POST /api/payments/webhook` | `X-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<raw>")>` | `{"id", "type", "data": {"order_id", "amount"}}` |
| `POST /api/v1/payments/webhooks/mock` | `X-Payment-Signature: sha256=<hex>`, `X-Payment-Event-Id: <id>` | Versioned event envelope |

### Security Controls
1. **Constant-time HMAC comparison** via `crypto.timingSafeEqual` (prevents timing attacks).
2. **Timestamp replay window** on `/api/payments/webhook`: rejects `|now - t| > PAYMENT_WEBHOOK_TOLERANCE_SECONDS` (default `300s`) with `401 WEBHOOK_TIMESTAMP_OUT_OF_RANGE`.
3. **Database-level deduplication:** Unique `(provider, providerEventId)` on `payment_webhook_events` guarantees identical retries within the window return `200 { status: "DUPLICATE", duplicate: true }` without re-mutating state.
4. **Strict invariant validation:** Rejects tampered amounts (`data.amount !== order.totalAmountPaise`) with `400 INVALID_PAYMENT_AMOUNT` while auditing the ignored webhook event.
5. **Atomic confirmation:** `payment.succeeded` transitions `payment → SUCCEEDED`, transitions `order → CONFIRMED`, appends `OrderStatusHistory`, and inserts `ORDER_CONFIRMED` into `outbox_events` in **one transaction**.

---

## 12. AI Support & Delay Intelligence

Implemented in `src/modules/support/`.

### Grounded Customer Support (`POST /api/support/ask`)
- Runs a bounded multi-iteration tool-calling loop (`AI_MAX_TOOL_ITERATIONS`, default `4`) backed by Azure OpenAI / Microsoft Foundry (`DefaultAzureCredential`).
- Read-only tools scoped strictly to the authenticated customer's `userId`:
  - `get_order_details`
  - `get_order_timeline`
  - `get_delivery_status`
  - `get_delivery_eta`
- **Forced Grounding Defense-in-Depth:** If the LLM attempts to return an answer without invoking any backend tool, the service automatically executes `get_order_details` + `get_order_timeline`, feeds the authoritative JSON back to the LLM, and forbids invented statuses.
- Returns `{ answer, sources, grounded, toolsCalled, unavailableData, usage, latencyMs }`.

### Operations Delay Intelligence (`/api/v1/support/delays/*`, `ADMIN` only)
- Deterministic SLA engine ([delay-rules.ts](src/modules/support/delay-intelligence/delay-rules.ts)) computes objective stage durations and candidate reasons (`RESTAURANT_PREPARATION`, `RIDER_ASSIGNMENT`, `RIDER_PICKUP`, `DELIVERY_TRANSIT`, `SYSTEM_DISPATCH`, `NONE`, `UNKNOWN`).
- Invokes the LLM only when objective delay signals exist.
- **Hallucination anchoring:** Any LLM-returned `primaryReason` not supported by backend candidate signals is rejected and anchored back to the deterministic classification; falls back cleanly to `DETERMINISTIC_FALLBACK` on provider error or timeout.

---

## 13. Redis Keyspace Reference

| Key Pattern | Type | TTL | Purpose |
| :--- | :--- | :--- | :--- |
| `riders:locations` | Geo Sorted Set | Persistent | Active rider coordinates keyed by `RiderProfile.id` |
| `riders:heartbeat:{profileId}` | String (ms) | `60s` | Online liveness; expiry automatically marks rider offline |
| `tracking:rider:meta:{profileId}` | Hash | `300s` | Latest `lat`, `lng`, `heading`, `speedMps`, `accuracyM`, `updatedAt` |
| `tracking:rider:persist:{profileId}` | Hash | `300s` | Last PG breadcrumb coords & timestamp (15s / 50m throttle) |
| `tracking:rider:active-orders:{profileId}` | Set | `6h` | Active order IDs for fast GPS fan-out without PG lookup |
| `tracking:order:snapshot:{orderId}` | String (JSON) | `6h` / `30m` | Cached full tracking snapshot for instant join |
| `tracking:order:seq:{orderId}` | String (int) | `6h` | Monotonic SSE event sequence counter |
| `tracking:order:events:{orderId}` | List (max 50) | `30m` | Bounded replay buffer for `Last-Event-ID` reconnects |
| `tracking:channel:order:{orderId}` | Pub/Sub | — | Real-time fan-out channel for order SSE subscribers |
| `tracking:sse-ticket:{ticketId}` | String (JSON) | `60s` | Single-use opaque SSE auth ticket (consumed with `GETDEL`) |
| `revoked:session:{sid}` / `revoked:jti:{jti}` | String | Token TTL | Instant JWT revocation checks |

---

## 14. Rate Limiting & Security Controls

- **Helmet** security headers across all routes (CSP relaxed *only* on `/docs` for Swagger UI).
- **Strict CORS allowlist** (`*` rejected by Zod startup validation when credentials are enabled).
- **Layered rate limiters** (`src/middleware/rate-limiter.ts`):
  - `globalLimiter`: `300 req / 15 min` per IP (skips rider GPS ingestion, webhooks, and eval-mode simulator routes).
  - `riderLocationLimiter`: `60 req / min` per authenticated rider (12× headroom over 5s ping interval).
  - `authLimiter`: `10 req / 15 min` per IP; `refreshLimiter`: `60 req / 15 min` per IP.
  - `sseTicketLimiter`: `30 req / min` per user; `supportAskLimiter`: `15 req / min` per customer.
- **Consistent error envelope:** `{ success: false, message, code, requestId, details? }` across every endpoint via centralized `errorHandler`.
- **No hardcoded secrets** in code or Docker image; Zod validates all env vars at boot (fail-fast).

---

## 15. Scaling Analysis (50,000 Orders/Day)

At **50,000 orders/day** (~0.58 orders/sec average, ~5–10 orders/sec peak):
- **Active riders at peak:** ~2,000 riders × 1 ping / 5s = **~400 GPS pings/sec**.
  - Handled effortlessly by a single Redis 7 instance (>50,000 ops/sec) using 1 Lua round-trip per ping.
  - Throttled PostgreSQL writes drop from 400 inserts/s to **~40–100 inserts/s** (15s/50m gate).
- **Next-level horizontal scaling (500k+ orders/day):**
  - Cache `pickup/dropoff` coordinates inside `tracking:rider:meta` / active-order hash to eliminate the `prisma.delivery.findMany` lookup on active-delivery GPS ticks.
  - Partition `delivery_location_points` by day (`recordedAt`) or move historical breadcrumbs to TimescaleDB / object storage.
  - Shard BullMQ workers horizontally (safe today via `FOR UPDATE SKIP LOCKED` + row locks) and run Redis Sentinel/Cluster for HA.
  - Back `express-rate-limit` with `rate-limit-redis` when running multiple API replicas.
  - Keep SSE hub horizontally scaled automatically — it already fans out over Redis Pub/Sub!

---

## 16. Deployment Topologies

The single [Dockerfile](Dockerfile) supports both deployment modes:

| Mode | Command / Target | When to Use |
| :--- | :--- | :--- |
| **Single deployable (default)** | `docker build -t tomato-live:prod .` (`RUN_WORKERS=true`) | Simple PaaS deploy (Render, Railway, Fly.io, Azure Container Apps) |
| **Split API + Worker** | API with `RUN_WORKERS=false`, plus `--target worker` | Independent scaling of HTTP/SSE pods vs. dispatch workers |
| **Release Migration Job** | `--target migrator` or `RUN_MIGRATIONS=true` | Run Prisma migrations safely on empty/updated databases |

---

## 17. Walkthrough Q&A

### Q1: How do you prevent double assignment under parallel dispatch?
Three independent layers:
1. Canonical `FOR UPDATE` row locking (`orders` → `rider_profiles`) in every dispatch/accept transaction.
2. Optimistic compare-and-swap: `UPDATE orders SET "riderId" = $1 WHERE id = $2 AND "riderId" IS NULL AND status = 'READY_FOR_PICKUP'`.
3. PostgreSQL partial unique index preventing multiple concurrent `PENDING` (or `ACCEPTED`) offers on the same order.

### Q2: What happens when a rider accepts after the 30-second timeout?
`acceptDeliveryOffer` reads `now` **after** acquiring the `orders` and `rider_profiles` row locks. If `offer.expiresAt <= now`, it does **not** roll back — it commits `status = EXPIRED` together with a `REDISPATCH_ORDER` outbox event, returns **`409 OFFER_EXPIRED`**, and the async worker immediately offers the order to the next nearest eligible rider (excluding riders already offered that order). If a delayed BullMQ expiry job is ever missed, the 15s reconciliation sweep recovers it automatically.

### Q3: How do location writes scale?
Each 5s ping hits a single atomic **Redis Lua script** (`GEOADD` + `SET EX 60` heartbeat + `HSET` metadata hash) that drops out-of-order stale timestamps. Historical PostgreSQL writes are throttled to at most once every **15 seconds or 50 meters**, and live SSE updates fan out through **Redis Pub/Sub** only to orders with active viewers.
