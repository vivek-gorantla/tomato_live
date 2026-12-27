<div align="center">

![Tomato Live — Real-Time Order Dispatch & Live Tracking Backend](docs/images/hero-banner.jpg)

# Architecture & Engineering Design

**Deep-dive technical blueprint for Tomato Live — engineered for 50,000+ orders/day, zero double assignments, sub-second geo-dispatch, live SSE tracking with ETA, signed webhook security, and grounded AI support.**

</div>

---

## Table of Contents

1. [Product-to-Architecture Mapping](#1-product-to-architecture-mapping)
2. [System Overview](#2-system-overview)
3. [Module & File Blueprint](#3-module--file-blueprint)
4. [Data Model & ER Diagram](#4-data-model--er-diagram)
5. [Order Lifecycle, State Machine & Idempotency](#5-order-lifecycle-state-machine--idempotency)
6. [Transactional Outbox & Async Dispatch Flow](#6-transactional-outbox--async-dispatch-flow)
7. [Concurrency Guarantees & Deadlock Prevention](#7-concurrency-guarantees--deadlock-prevention)
8. [Route-Aware 2-Order Batching (Bonus)](#8-route-aware-2-order-batching-bonus)
9. [Surge-Aware Assignment & Dynamic Radius (Bonus)](#9-surge-aware-assignment--dynamic-radius-bonus)
10. [Rider Location Ingestion & Offline Detection](#10-rider-location-ingestion--offline-detection)
11. [Real-Time SSE Tracking & ETA Calculation](#11-real-time-sse-tracking--eta-calculation)
12. [Payment Webhook Security & Replay Protection](#12-payment-webhook-security--replay-protection)
13. [Grounded AI Support & Delay Intelligence](#13-grounded-ai-support--delay-intelligence)
14. [Redis Keyspace Reference](#14-redis-keyspace-reference)
15. [Rate Limiting & Security Controls](#15-rate-limiting--security-controls)
16. [Scaling Analysis (50K → 500K Orders/Day)](#16-scaling-analysis-50k--500k-ordersday)
17. [Cloud Deployment Topology (Azure & Docker)](#17-cloud-deployment-topology-azure--docker)
18. [Trade-offs & Key Design Decisions](#18-trade-offs--key-design-decisions)
19. [Walkthrough Q&A](#19-walkthrough-qa)

---

## 1. Product-to-Architecture Mapping

| Domain | Product Goal | Core Design Pattern | Failure Mode Prevented | Key Source Files |
| :--- | :--- | :--- | :--- | :--- |
| **Identity & Access** | 4 roles (`CUSTOMER`, `RESTAURANT`, `RIDER`, `ADMIN`) | JWT access + rotating refresh sessions + reuse detection | Token theft, cross-user order access | [`auth/`](src/modules/auth/), [`authenticate.ts`](src/middleware/authenticate.ts), [`authorize.ts`](src/middleware/authorize.ts) |
| **Order Intake** | Exact-once order creation under retries | DB unique `Idempotency-Key` + canonical SHA-256 request hash | Duplicate orders, double stock deduction | [`idempotency.service.ts`](src/modules/orders/idempotency.service.ts), [`order.service.ts`](src/modules/orders/order.service.ts) |
| **Order Lifecycle** | Strictly legal transitions + audit trail | Declarative state transition table + optimistic CAS + M6 payment gate | Illegal jumps, accepting unpaid orders | [`order.state-machine.ts`](src/modules/orders/order.state-machine.ts) |
| **Payments** | Tamper-proof async confirmation | Raw-body HMAC-SHA256 (`t=,v1=`) + ±300s replay check + event dedupe | Forged, tampered, or replayed webhooks | [`timestamped-signature.service.ts`](src/modules/payments/webhooks/timestamped-signature.service.ts), [`eval-webhook.service.ts`](src/modules/payments/webhooks/eval-webhook.service.ts) |
| **Rider Fleet** | Track 5s GPS pings & detect silent riders | Atomic Redis Lua (`GEOADD` + `SET EX 60` + `HSET`) | Out-of-order GPS drift, ghost riders | [`location-ingestion.service.ts`](src/modules/tracking/location-ingestion.service.ts), [`rider.service.ts`](src/modules/riders/rider.service.ts) |
| **Dispatch** | Assign nearest free rider asynchronously | Transactional outbox (`SKIP LOCKED`) → BullMQ + locks + partial unique index | Double assignment, capacity overflow, lost jobs | [`outbox.worker.ts`](src/modules/dispatch/workers/outbox.worker.ts), [`dispatch.engine.ts`](src/modules/dispatch/dispatch.engine.ts), [`delivery-offer.service.ts`](src/modules/dispatch/delivery-offer.service.ts) |
| **Optimization** | Higher throughput under city peak load | Route-aware 2-order batching + surge radius (`5 → 12 km`) | Bad cross-town detours, starved surge zones | [`batching.service.ts`](src/modules/dispatch/batching.service.ts), [`surge.service.ts`](src/modules/dispatch/surge.service.ts) |
| **Live Tracking** | Smooth real-time map & live ETA | Redis Pub/Sub SSE hub + 50-event replay buffer + Haversine ETA | Dropped frames on reconnect, stale ETAs | [`sse-hub.service.ts`](src/modules/tracking/sse/sse-hub.service.ts), [`eta.service.ts`](src/modules/tracking/eta.service.ts) |
| **AI Support & Ops** | Trustworthy customer answers & delay tags | Bounded tool-calling loop + forced grounding + SLA fallback | Hallucinated statuses, blind ops delays | [`ai-support.service.ts`](src/modules/support/ai/ai-support.service.ts), [`delay-classifier.service.ts`](src/modules/support/delay-intelligence/delay-classifier.service.ts) |

---

## 2. System Overview

![Tomato Live System Architecture](docs/images/architecture-overview.jpg)

Tomato Live is structured as a **modular monolith** on **Node.js 24, Express 5, TypeScript, Prisma 7 (PostgreSQL 17), Redis 7, and BullMQ**. All critical invariants are enforced in PostgreSQL transactions, while Redis handles sub-millisecond geospatial queries, TTL-based presence, and real-time Pub/Sub fan-out.

```mermaid
flowchart TB
    subgraph Clients["Clients & External Providers"]
        C["Customer App"]
        R["Restaurant Panel"]
        D["Rider App (5s GPS Pings)"]
        P["Payment Provider (HMAC-SHA256)"]
    end

    subgraph Edge["Express 5 API (src/app.ts)"]
        SEC["Helmet + CORS + Pino Logger + Layered Rate Limiters"]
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

### Core Architectural Invariants
- **No dispatch inside HTTP requests:** Marking an order `READY` atomically updates status and writes an `OutboxEvent` inside one DB transaction, returning `200` immediately.
- **PostgreSQL = source of truth; Redis = hot acceleration path:** Assignments, stock, payments, idempotency, and audit history live strictly in Postgres.
- **Zero-trust client inputs:** Prices, totals, order ownership, payment amounts, and GPS timestamps are always verified server-side.
- **Single deployable or split scale:** One [Dockerfile](Dockerfile) runs embedded workers (`RUN_WORKERS=true`), standalone workers (`--target worker`), or migrations (`--target migrator`).

---

## 3. Module & File Blueprint

```text
src/
├── app.ts                              # Express pipeline, raw webhooks before express.json(), /docs, routers
├── server.ts                           # Bootstraps PG, Redis, optional embedded workers, graceful shutdown
├── config/                             # Zod env validation, Prisma, Redis, BullMQ, Pino logger
├── docs/openapi.ts                     # OpenAPI 3.0.3 spec served at /docs & /docs/openapi.json
├── lib/                                # JWT signing/verification, bcrypt password hashing
├── middleware/                         # authenticate, authorize, rate-limiter, request-logger, error-handler
├── routes/health.routes.ts             # Container liveness/readiness probe (/api/v1/health)
├── workers/
│   ├── runner.ts                       # Shared startDispatchWorkers() lifecycle manager
│   └── index.ts                        # Standalone worker entrypoint (npm run worker)
└── modules/
    ├── auth/                           # Register, login, rotating refresh sessions, reuse detection
    ├── restaurants/ & menu/            # Store & menu CRUD, Redis menu caching
    ├── orders/                         # Idempotent creation, state machine, stock CAS, outbox emission
    ├── payments/                       # Initiation, mock simulation, /v1 & /api raw-body HMAC webhooks
    ├── riders/                         # Profile, per-rider capacity, availability, 60s heartbeat
    ├── dispatch/
    │   ├── dispatch.service.ts         # Redis GEOSEARCH, heartbeat, availability & capacity filters
    │   ├── batching.service.ts         # Route-aware 2-order Haversine batch scorer & stop sequencing
    │   ├── surge.service.ts            # Live demand/supply zone classifier & dynamic radius expansion
    │   ├── dispatch.engine.ts          # Orchestrates surge -> discovery -> batching -> offer creation
    │   ├── delivery-offer.service.ts   # Locked create / accept / reject / expire offer transactions
    │   ├── queues/                     # BullMQ dispatch & offer-expiry queues
    │   └── workers/                    # outbox, dispatch, expiry, reconcile workers
    ├── tracking/
    │   ├── location-ingestion.service.ts # Atomic Lua GPS write + throttled PG breadcrumbs
    │   ├── eta.service.ts              # Haversine + urban road factor + blended sensor speed ETA
    │   ├── delivery.service.ts         # Delivery lifecycle sync & idle rider release
    │   └── sse/                        # SseHub (Redis Pub/Sub + replay) & single-use SSE tickets
    ├── support/
    │   ├── ai/                         # Tool-calling loop + forced grounding + Azure OpenAI provider
    │   ├── tools/                      # Read-only order & delivery tools scoped to caller
    │   └── delay-intelligence/         # SLA rules + AI delay reason classifier + deterministic fallback
    └── compat/                         # /api/* contract compatibility layer & env-gated eval hooks
```

---

## 4. Data Model & ER Diagram

Defined in [prisma/schema.prisma](prisma/schema.prisma) with **10 versioned migrations** in `prisma/migrations/`.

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

### Storage-Level Integrity Constraints
| Constraint | Table | Guarantee |
| :--- | :--- | :--- |
| `UNIQUE (customerId, idempotencyKey)` | `idempotency_records` | Exact-once order creation even under simultaneous duplicate requests |
| Partial `UNIQUE (orderId) WHERE status = 'PENDING'` | `delivery_offers` | Impossible to hold two concurrent pending offers for one order |
| `UNIQUE (orderId)` | `deliveries` | At most one delivery tracking record per order |
| `UNIQUE (provider, providerEventId)` | `payment_webhook_events` | Exact-once webhook processing across retries and replays |
| `UNIQUE (orderId, attemptNumber)` | `payments` | Strict monotonic payment attempt numbering |
| `CHECK (capacity >= 1)` | `rider_profiles` | Valid per-rider concurrent delivery limit |
| `CHECK (delayMinutes >= 0)` & `CHECK (confidence ∈ [0,1])` | `order_delay_analyses` | Clean delay intelligence analytics |

---

## 5. Order Lifecycle, State Machine & Idempotency

![Tomato Live Order Lifecycle, Idempotency & Payment Security Flow](docs/images/order-lifecycle-payment-flow.jpg)

```mermaid
stateDiagram-v2
    [*] --> PLACED : POST /api/orders (Idempotency-Key)
    PLACED --> CONFIRMED : Payment Webhook SUCCEEDED (or ACCEPTED w/ payment)
    PLACED --> REJECTED : Restaurant / Admin
    PLACED --> CANCELLED : Customer / Admin (stock restocked)

    CONFIRMED --> PREPARING : Restaurant / Admin
    CONFIRMED --> READY_FOR_PICKUP : Restaurant / Admin (direct READY alias)
    CONFIRMED --> CANCELLED : Customer / Restaurant / Admin (stock restocked)

    PREPARING --> READY_FOR_PICKUP : Restaurant / Admin

    READY_FOR_PICKUP --> OUT_FOR_DELIVERY : Assigned Rider / Admin (PICKED_UP alias)
    OUT_FOR_DELIVERY --> DELIVERED : Assigned Rider / Admin

    DELIVERED --> [*]
    CANCELLED --> [*]
    REJECTED --> [*]
```

### Status Alias Mapping & Authorization Matrix
| External Alias | Internal Enum | Allowed Actors | Ownership Rule |
| :--- | :--- | :--- | :--- |
| `ACCEPTED` | `CONFIRMED` | Payment webhook · `RESTAURANT` · `ADMIN` | Restaurant owner; requires `SUCCEEDED` payment on `/api/orders/:id/status` (`402` otherwise) |
| `PREPARING` | `PREPARING` | `RESTAURANT` · `ADMIN` | Restaurant owner |
| `READY` | `READY_FOR_PICKUP` | `RESTAURANT` · `ADMIN` | Restaurant owner; emits `ORDER_READY_FOR_PICKUP` outbox event |
| `PICKED_UP` | `OUT_FOR_DELIVERY` | `RIDER` · `ADMIN` | Must be the assigned rider |
| `DELIVERED` | `DELIVERED` | `RIDER` · `ADMIN` | Must be the assigned rider; releases rider if idle |
| `CANCELLED` | `CANCELLED` | `CUSTOMER` (`PLACED`/`CONFIRMED`) · `RESTAURANT` (`CONFIRMED`) · `ADMIN` | Restocks finite inventory atomically |
| `REJECTED` | `REJECTED` | `RESTAURANT` (`PLACED`) · `ADMIN` | Restocks finite inventory atomically |

### Idempotent Order Creation Algorithm
1. Validate printable ASCII `Idempotency-Key` header (1–128 chars).
2. Compute canonical SHA-256 `requestHash` over sorted/merged line items, restaurant, address, coordinates, and notes.
3. Fast-path lookup on `idempotency_records`.
4. Inside one PostgreSQL transaction:
   - Insert `PROCESSING` row (concurrent duplicates wait on unique index).
   - Fetch authoritative prices from PostgreSQL (client prices never accepted).
   - Atomically decrement finite stock in **sorted `menuItemId` order** (deadlock-free).
   - Create `Order`, `OrderItem` snapshots, and initial `OrderStatusHistory`.
   - Mark `idempotency_records` `COMPLETED` with exact serialized response body.
5. Replayed identical request returns cached response + `Idempotency-Replayed: true`. Reusing a key with a modified payload returns `409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`.

---

## 6. Transactional Outbox & Async Dispatch Flow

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
    API-->>R: 200 OK (no dispatch inside HTTP request)

    OW->>PG: SELECT ... FOR UPDATE SKIP LOCKED (30s lease)
    OW->>BQ: enqueueDispatchOrder(orderId)
    BQ->>DW: Process dispatch job
    DW->>PG: computeZoneSurge (READY unassigned demand)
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

### Fault Tolerance & Self-Healing
- **Outbox Worker** (`outbox.worker.ts`): `FOR UPDATE SKIP LOCKED` with a 30-second lease bump prevents duplicate publishing across concurrent workers; retries up to 10 attempts with backoff.
- **No-Rider Exponential Backoff** (`dispatch.worker.ts`): Delays `15s → 60s` up to 10 immediate retries before handing off to reconciliation.
- **Reconciliation Sweep** (`reconcile.worker.ts`): Runs every **15s** to expire missed overdue offers and re-queue stuck unassigned `READY_FOR_PICKUP` orders (verified live: rescued 5 stuck orders in the local simulator run!).

---

## 7. Concurrency Guarantees & Deadlock Prevention

| Race Condition | Multi-Layer Defense |
| :--- | :--- |
| **Two riders assigned to one order** | `orders FOR UPDATE` row lock + CAS (`WHERE id=$1 AND "riderId" IS NULL AND status='READY_FOR_PICKUP'`) + partial unique index on `delivery_offers` |
| **Rider exceeding carry capacity** | Per-rider `capacity` column (`CHECK >= 1`) re-counted inside the locked transaction on **both** offer creation and offer acceptance |
| **Cross-transaction deadlocks** | Strict global lock acquisition order: **`orders` → `rider_profiles` → `deliveries`** (and **`orders` → `payments`** for webhooks) |
| **Late accept racing with 30s expiry** | Both lock the exact same rows; `now` is evaluated *after* locking; loser sees `EXPIRED` and returns `409 OFFER_EXPIRED` |
| **Stock oversell under parallel orders** | Conditional SQL `UPDATE` decrement in ascending `menuItemId` order |
| **Double restock on concurrent cancel/reject** | Optimistic CAS on `orders.status` guarantees only one transaction enters restock |

---

## 8. Route-Aware 2-Order Batching (Bonus)

![Tomato Live Route-Aware Batching & Surge Radius Expansion](docs/images/batching-surge-visual.jpg)

Implemented in [batching.service.ts](src/modules/dispatch/batching.service.ts).

When a rider already holds **1 active order** and has spare capacity (`capacity > activeOrderCount`), dispatch evaluates route compatibility before offering a 2nd order:

1. **Pickup proximity** (when order 1 isn't yet `OUT_FOR_DELIVERY`): `haversine(P1, P2) <= 2.0 km + 0.5 · extraDetourKm`
2. **Dropoff proximity:** `haversine(D1, D2) <= 3.5 km + extraDetourKm`
3. **Optimal stop-sequence search:**
   - Not picked up yet: compares `P1 → P2 → D1 → D2` vs `P1 → P2 → D2 → D1`.
   - Already `OUT_FOR_DELIVERY`: compares `P2 → D1 → D2` vs `P2 → D2 → D1`.
4. **Worst-case detour cap:** `max(addedTotalDetourKm, addedExistingCustomerDetourKm) <= 2.5 km + extraDetourKm`
5. **Composite ranking score:**

$$\text{scoreKm} = \max\Big(0,\; d_{\text{rider} \to \text{pickup}} + 0.4_{\text{busy}} + 0.75 \cdot d_{\text{detour}} - 0.6_{\text{sameRestaurant}}\Big)$$

A nearby **same-restaurant corridor batch** beats a far idle rider, while high-detour cross-town pairs are rejected whenever compatible riders exist. Missing dropoff coordinates degrade gracefully to pickup-proximity/capacity scoring.

---

## 9. Surge-Aware Assignment & Dynamic Radius (Bonus)

Implemented in [surge.service.ts](src/modules/dispatch/surge.service.ts) and exposed at `GET /api/dispatch/surge?lat=&lng=`.

- **Demand:** Unassigned `READY_FOR_PICKUP` orders inside the base `5 km` bounding box.
- **Supply:** Riders inside Redis `GEOSEARCH` who hold an active 60s heartbeat key.

| Surge Level | Demand / Supply Ratio | Multiplier | Dynamic Radius | Extra Batch Detour Tolerance |
| :--- | :--- | :---: | :---: | :---: |
| 🟢 `NORMAL` | `< 1.0` | `1.0x` | `5 km` | `+0.0 km` |
| 🔵 `ELEVATED` | `>= 1.0` | `1.25x` | `7 km` | `+0.5 km` |
| 🟠 `HIGH` | `>= 1.5` | `1.5x` | `9 km` | `+1.0 km` |
| 🔴 `CRITICAL` | `>= 2.5` or `supply = 0 & demand > 0` | `2.0x` | `12 km` | `+1.5 km` |

---

## 10. Rider Location Ingestion & Offline Detection

![Tomato Live Realtime GPS & SSE Tracking Pipeline](docs/images/realtime-tracking-pipeline.jpg)

Implemented in [location-ingestion.service.ts](src/modules/tracking/location-ingestion.service.ts).

Each 5s ping (`POST /api/riders/:id/location`) runs **one atomic Redis Lua script**:

```lua
local incomingTs = tonumber(ARGV[1])
local storedTs = tonumber(redis.call("HGET", metaKey, "updatedAt") or "0")

if incomingTs < storedTs then
    return 0 -- Drop strictly older out-of-order GPS packet
end

redis.call("GEOADD", geoKey, lng, lat, riderProfileId)
redis.call("SET", heartbeatKey, nowMs, "EX", hbTtl) -- 60s auto-offline TTL
redis.call("HSET", metaKey, "latitude", lat, "longitude", lng,
    "heading", heading, "speedMps", speedMps, "accuracyM", accuracyM,
    "updatedAt", tostring(incomingTs))
redis.call("EXPIRE", metaKey, metaTtl)
return 1
```

- **Clock-skew guard:** Future device timestamps skewed beyond `30s` are clamped to server `now`.
- **Zero-cron offline detection:** When silent `> 60s`, `riders:heartbeat:{profileId}` expires automatically in Redis and dispatch immediately ignores that rider.
- **Throttled PostgreSQL cold storage:** Historical points write to `delivery_location_points` **only** when `>= 15s` elapsed **or** rider moved `>= 50m`.

---

## 11. Real-Time SSE Tracking & ETA Calculation

Implemented in [sse-hub.service.ts](src/modules/tracking/sse/sse-hub.service.ts) and [eta.service.ts](src/modules/tracking/eta.service.ts).

- **Authentication:** `Authorization: Bearer <token>` or single-use opaque `?ticket=<id>` (`60s` TTL via `GETDEL`, issued by `POST /api/v1/tracking/orders/:orderId/stream-ticket`).
- **Zero-drop subscription:** Subscribes to `tracking:channel:order:{orderId}` *before* reading the initial snapshot.
- **Replay buffer:** Redis `INCR` sequence IDs + capped 50-event list (`30 min` TTL) enable seamless `Last-Event-ID` reconnects; gaps send a fresh `tracking.snapshot`.
- **Connection hygiene:** `: keep-alive` every `20s`; limits `5` streams/user and `20` streams/order; auto-closes on `tracking.completed`.

### Phase-Aware ETA Model
- Great-circle Haversine distance × **`1.35`** urban road factor.
- Blended effective speed (clamping outliers outside `[1.5, 18] m/s` to `22 km/h` city default):

$$v_{\text{eff}} = \max\Big(10,\; 0.35 \cdot v_{\text{sensor,km/h}} + 0.65 \cdot 22\Big)$$

- Buffers: `ASSIGNED` (`+4 min` handover) · `ARRIVED_AT_RESTAURANT` (`+5 min` wait) · `PICKED_UP` (`+2 min` dropoff if `> 0.2 km`) · `DELIVERED` (`0 min`).

---

## 12. Payment Webhook Security & Replay Protection

Raw-body webhook routers are mounted **before `express.json()`** in [app.ts](src/app.ts):

| Endpoint | Signature Header | Payload |
| :--- | :--- | :--- |
| `POST /api/payments/webhook` | `X-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<raw>")>` | `{"id", "type", "data": {"order_id", "amount"}}` |
| `POST /api/v1/payments/webhooks/mock` | `X-Payment-Signature: sha256=<hex>`, `X-Payment-Event-Id: <id>` | Versioned event envelope |

1. **Constant-time comparison** via `crypto.timingSafeEqual`.
2. **Replay-window check:** Rejects `|now - t| > PAYMENT_WEBHOOK_TOLERANCE_SECONDS` (`300s` default) with `401 WEBHOOK_TIMESTAMP_OUT_OF_RANGE`.
3. **Database idempotency:** Unique `(provider, providerEventId)` returns `200 { status: "DUPLICATE", duplicate: true }` for identical retries.
4. **Tamper rejection:** Rejects amount mismatches (`data.amount !== order.totalAmountPaise`) with `400 INVALID_PAYMENT_AMOUNT`.
5. **Atomic confirmation:** Marks `payment → SUCCEEDED`, transitions `order → CONFIRMED`, records audit history, and writes `ORDER_CONFIRMED` outbox event inside one transaction.

---

## 13. Grounded AI Support & Delay Intelligence

![Tomato Live Grounded AI Support & Delay Intelligence](docs/images/ai-support-grounding-flow.jpg)

- **Customer AI Support (`POST /api/support/ask`):** Bounded tool-calling loop (`AI_MAX_TOOL_ITERATIONS=4`) backed by Azure OpenAI / Microsoft Foundry. Executes only 4 read-only, caller-scoped tools: `get_order_details`, `get_order_timeline`, `get_delivery_status`, `get_delivery_eta`.
- **Forced Grounding Gate:** If the LLM tries to answer without calling a tool, the backend automatically executes `get_order_details` + `get_order_timeline` and injects authoritative JSON before returning — **preventing hallucinated statuses**.
- **Admin Delay Intelligence (`/api/v1/support/delays/*`):** Deterministic SLA rules compute objective stage durations (`RESTAURANT_PREPARATION`, `RIDER_ASSIGNMENT`, `RIDER_PICKUP`, `DELIVERY_TRANSIT`, `SYSTEM_DISPATCH`, `NONE`, `UNKNOWN`). LLM outputs are anchored against candidate signals and fall back cleanly to `DETERMINISTIC_FALLBACK` on timeout/error.

---

## 14. Redis Keyspace Reference

| Key Pattern | Type | TTL | Purpose |
| :--- | :--- | :--- | :--- |
| `riders:locations` | Geo Sorted Set | Persistent | Rider positions keyed by `RiderProfile.id` |
| `riders:heartbeat:{profileId}` | String (ms) | `60s` | Online presence; expiry marks rider offline |
| `tracking:rider:meta:{profileId}` | Hash | `300s` | Latest telemetry + monotonic `updatedAt` |
| `tracking:rider:persist:{profileId}` | Hash | `300s` | Last PG breadcrumb coords & timestamp (15s / 50m gate) |
| `tracking:rider:active-orders:{profileId}` | Set | `6h` | Active order IDs for fast fan-out |
| `tracking:order:snapshot:{orderId}` | String (JSON) | `6h` / `30m` | Cached snapshot for instant SSE join |
| `tracking:order:seq:{orderId}` | String (int) | `6h` | Monotonic SSE event sequence ID |
| `tracking:order:events:{orderId}` | List (max 50) | `30m` | `Last-Event-ID` reconnect replay buffer |
| `tracking:channel:order:{orderId}` | Pub/Sub | — | Live SSE broadcast channel |
| `tracking:sse-ticket:{ticketId}` | String (JSON) | `60s` | Single-use opaque SSE auth ticket (`GETDEL`) |
| `revoked:session:{sid}` / `revoked:jti:{jti}` | String | Token TTL | Instant JWT revocation |

---

## 15. Rate Limiting & Security Controls

- **Helmet** security headers everywhere (CSP relaxed strictly on `/docs`).
- **Exact CORS allowlist** (wildcard `*` rejected at boot when credentials enabled).
- **Layered limiters** (`src/middleware/rate-limiter.ts`): Global (`300/15m`), Auth (`10/15m`), Refresh (`60/15m`), SSE tickets (`30/m`), AI support (`15/m`), per-rider GPS (`60/m`). GPS pings, webhooks, and eval-mode simulator routes bypass the IP-wide limiter.
- **Uniform error envelope:** `{ success: false, message, code, requestId, details? }`.
- **Fail-fast Zod env validation** — zero hardcoded secrets in source or Docker image.

---

## 16. Scaling Analysis (50K → 500K Orders/Day)

At **50,000 orders/day** (~0.58 orders/sec average, ~5–10 orders/sec peak):
- **Peak rider fleet:** ~2,000 riders × 1 ping / 5s = **~400 GPS pings/sec** (single Redis 7 handles >50,000 ops/sec).
- **PG cold breadcrumb writes:** Reduced from ~400/s to **~40–100/s** via the 15s / 50m throttle gate.

**Scaling to 500K+ orders/day:**
- Cache `pickup/dropoff` coordinates in Redis to remove the `prisma.delivery.findMany` read on active GPS ticks.
- Partition `delivery_location_points` by day or offload to TimescaleDB / object storage.
- Scale BullMQ dispatch workers horizontally (already race-safe via `SKIP LOCKED` + row locks).
- Back `express-rate-limit` with `rate-limit-redis` across multiple API replicas.
- SSE hub already scales horizontally out of the box via Redis Pub/Sub.

---

## 17. Cloud Deployment Topology (Azure & Docker)

| Target | Mode | Command / Config |
| :--- | :--- | :--- |
| **Default (`runner`)** | Single Container Apps deploy | `RUN_WORKERS=true`, `RUN_MIGRATIONS=true`, `PORT=5000` |
| **Worker (`--target worker`)** | Dedicated worker replica | `node dist/workers/index.js` |
| **Migrator (`--target migrator`)** | Release/init migration job | `prisma migrate deploy --config prisma7.config.ts` |

> **Production Azure Notes:** Use `sslmode=require` on `DATABASE_URL` for PostgreSQL Flexible Server. For Azure Cache for Redis, note that `src/config/redis.ts` currently connects without `tls: {}`; enable non-TLS port `6379` for quick eval or add `REDIS_TLS=true` (`tls: {}`) for port `6380` in production. Authenticate to Azure OpenAI / Foundry via System-Assigned Managed Identity (`DefaultAzureCredential`).

---

## 18. Trade-offs & Key Design Decisions

| Decision | Chosen Approach | Alternative Considered | Why Chosen & Trade-off |
| :--- | :--- | :--- | :--- |
| **Service Topology** | **Modular monolith** with optional split worker target (`RUN_WORKERS=true` or `--target worker`) | Microservices from day one | Lower operational complexity, shared ACID transactions across orders/payments/outbox, and faster local dev; clear module boundaries allow splitting workers or services later |
| **Geospatial & Presence** | **Redis 7 `GEOSEARCH` + atomic Lua script + 60s TTL heartbeat** | PostGIS spatial queries | Sub-millisecond writes/reads for 5s GPS pings (~400 writes/sec at peak) and zero-cron offline detection; trade-off is maintaining Redis as a hot index hydrated by heartbeats instead of querying PG directly |
| **Cold GPS Storage** | **Throttled PostgreSQL breadcrumbs** (every 15s or 50m) | Persist every 5s GPS ping | Cuts DB write load by 3×–10× while keeping smooth history; trade-off is slightly coarser historical trails than raw 5s telemetry |
| **Async Dispatch Queue** | **PostgreSQL Transactional Outbox (`FOR UPDATE SKIP LOCKED`) + BullMQ** | Direct HTTP dispatch or Kafka | Prevents lost dispatch jobs and eliminates dual-write bugs without Kafka's operational overhead; trade-off is ~0–2s outbox polling latency |
| **Double-Assignment Safety** | **Canonical `FOR UPDATE` row locks (`orders` → `rider_profiles`) + CAS + partial unique index** | Redis distributed lock (Redlock) alone | Database-enforced correctness cannot drift across GC pauses, clock skew, or Redis failovers; trade-off is slightly higher write serialization per single order |
| **ETA Calculation** | **Haversine × 1.35 urban road factor + blended sensor speed + phase buffers** | External routing API (Google Maps / Mapbox) | Zero external latency, cost, or rate-limit dependency during high-frequency GPS updates; trade-off is approximate road ETA instead of live traffic routing (provider interface is swappable) |
| **Rate Limiting Store** | **`express-rate-limit` in-memory store** | `rate-limit-redis` | Simple zero-dependency setup for single-instance deployment with layered per-route/per-rider limits; trade-off is limits are per-replica until backed by Redis on horizontal API scaling |
| **AI Grounding & Delays** | **Read-only caller-scoped tools + forced grounding gate + deterministic SLA fallback** | Direct LLM prompt or pure rules | Guarantees zero hallucinated order statuses and stays useful during LLM outages; trade-off is extra tool-call round-trips (~0.5–1.5s latency) on customer support queries |
| **Auth for SSE** | **Bearer JWT header or single-use 60s Redis `?ticket=`** | Long-lived JWT in query string | Prevents leaking access tokens into proxy/server access logs from browser `EventSource`; trade-off is one extra ticket-issue call for browser clients |

---

## 19. Walkthrough Q&A

### Q1 · How do you prevent double assignment under parallel dispatch?
Three independent layers:
1. Canonical `FOR UPDATE` row locking (`orders` → `rider_profiles`) in every dispatch/accept transaction.
2. Optimistic CAS update: `UPDATE orders SET "riderId" = $1 WHERE id = $2 AND "riderId" IS NULL AND status = 'READY_FOR_PICKUP'`.
3. PostgreSQL partial unique index prohibiting multiple concurrent `PENDING` (or `ACCEPTED`) offers per order.

### Q2 · What happens when a rider accepts after the 30-second timeout?
`acceptDeliveryOffer` reads `now` **after** acquiring the `orders` and `rider_profiles` row locks. If `offer.expiresAt <= now`, it commits `status = EXPIRED` together with a `REDISPATCH_ORDER` outbox event (rather than rolling back), returns **`409 OFFER_EXPIRED`**, and the async worker immediately dispatches to the next nearest eligible rider. Any missed delayed expiry job is recovered by the 15s reconciliation sweep.

### Q3 · How do location writes scale?
Every 5s GPS ping executes **one atomic Redis Lua script** (`GEOADD` + `SET EX 60` heartbeat + `HSET` metadata hash) dropping strictly stale out-of-order timestamps. PostgreSQL breadcrumb writes are throttled to once every **15 seconds or 50 meters**, and live SSE updates fan out over **Redis Pub/Sub** strictly to orders with active listeners.
