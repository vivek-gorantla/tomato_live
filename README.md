<div align="center">

<!-- Animated falling-tomatoes hero banner (GitHub-native SVG animations) -->
<img src="docs/images/tomato-rain-banner.svg" alt="Tomato Live — Animated falling tomatoes hero banner" width="100%" />

<br />

[![Live Frontend](https://img.shields.io/badge/LIVE-Frontend%20App-E23744?style=for-the-badge&logo=vercel&logoColor=white)](https://tomato-live-frontend-five.vercel.app/)
[![Live Production](https://img.shields.io/badge/LIVE-Railway%20Production-10B981?style=for-the-badge&logo=railway&logoColor=white)](https://respectful-forgiveness-production-f15da0db.up.railway.app/api/v1/health)
[![Swagger UI](https://img.shields.io/badge/Swagger%20UI-%2Fdocs-6BA539?style=for-the-badge&logo=swagger&logoColor=white)](https://respectful-forgiveness-production-f15da0db.up.railway.app/docs)
[![OpenAPI JSON](https://img.shields.io/badge/OpenAPI-3.0.3%20JSON-85EA2D?style=for-the-badge&logo=openapiinitiative&logoColor=black)](https://respectful-forgiveness-production-f15da0db.up.railway.app/docs/openapi.json)
[![Architecture](https://img.shields.io/badge/Design%20Doc-ARCHITECTURE.md-E23744?style=for-the-badge&logo=markdown&logoColor=white)](ARCHITECTURE.md)

<br />

[![Node.js](https://img.shields.io/badge/Node.js-24-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict%20ESM-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Express 5](https://img.shields.io/badge/Express-5.x-000000?style=flat-square&logo=express&logoColor=white)](https://expressjs.com/)
[![PostgreSQL 17](https://img.shields.io/badge/PostgreSQL-17-4169E1?style=flat-square&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Prisma 7](https://img.shields.io/badge/Prisma-7-2D3748?style=flat-square&logo=prisma&logoColor=white)](https://www.prisma.io/)
[![Redis 7](https://img.shields.io/badge/Redis-7%20GEO%20%2B%20Lua-DC382D?style=flat-square&logo=redis&logoColor=white)](https://redis.io/)
[![BullMQ](https://img.shields.io/badge/BullMQ-Async%20Queues-E23744?style=flat-square)](https://bullmq.io/)
[![Azure OpenAI](https://img.shields.io/badge/AI-Azure%20OpenAI%20%2F%20Foundry-0078D4?style=flat-square&logo=microsoftazure&logoColor=white)](#6-grounded-ai-support--delay-intelligence)
[![Docker](https://img.shields.io/badge/Docker-Multi--Stage-2496ED?style=flat-square&logo=docker&logoColor=white)](Dockerfile)

<br />

### **300 / 300 Orders Delivered Live** &nbsp;·&nbsp; **0 Double Assignments** &nbsp;·&nbsp; **0 Capacity Violations** &nbsp;·&nbsp; **319ms Dispatch** &nbsp;·&nbsp; **27 / 27 Live Rubric Passed**

</div>

<img src="docs/images/animated-divider.svg" alt="" width="100%" />

## Overview

**Tomato Live** is a high-concurrency food delivery dispatch, live tracking, payment verification, and grounded AI support backend engineered for **50,000+ orders/day in a single city**.

When a restaurant marks food **`READY`**:
- Dispatch runs **asynchronously** via a PostgreSQL transactional **outbox (`SKIP LOCKED`) → BullMQ queue** (never inside the HTTP request).
- **Zero double assignments** are guaranteed by canonical row locking (`orders` → `rider_profiles`), optimistic CAS updates, and a PostgreSQL partial unique index.
- **Per-rider capacity** is enforced strictly inside locked transactions (with **route-aware 2-order batching** and **surge-aware dynamic radius expansion**).
- Customers watch riders move **live over SSE** with a **phase-aware updating ETA** powered by an atomic **Redis Lua script** and **Pub/Sub replay buffer**.
- AI support answers *"where is my order?"* and *"why is it late?"* strictly from **live read-only backend tool calls** — **never inventing a status**.

---

## Live Frontend & Test Sandbox Guide

> **Live Web App:** **[https://tomato-live-frontend-five.vercel.app/](https://tomato-live-frontend-five.vercel.app/)**

The deployed frontend lets you experience the **full live end-to-end flow** (Customer, Kitchen Partner, Rider, and Ops views) directly against the **Railway production backend** using **1-Click Test Sandbox Actors** — no manual signup or separate accounts required.

### Quick Start with Test Sandbox Sign-In Actors

1. **Open the App & Connect the Sandbox**
   - Visit **[tomato-live-frontend-five.vercel.app](https://tomato-live-frontend-five.vercel.app/)**.
   - Click the connection pill in the header (`Live · Sign In`) to open **Backend Connection & Auth**.
   - Stay on the **Live Railway API** toggle and select the **Quick Sandbox** tab.
   - Click **Start 1-Click Live Sandbox**.
   - Behind the scenes, this calls `POST /api/eval/actors` on Railway and mints **real JWT tokens** for three linked test actors near Bengaluru (stored in `localStorage`):
     - **Customer** (`CUSTOMER` token) — browse restaurants, place orders, track live SSE, and ask AI support.
     - **Restaurant / Kitchen Partner** (`RESTAURANT` token, with a default menu item) — prepare orders and mark them ready for dispatch.
     - **Delivery Rider** (`RIDER` token, seeded online in Redis GEO with `capacity: 2`) — receives dispatch offers and sends live GPS pings every 5 seconds.
   - The header badge switches to **`Live · Sandbox`**. *(You can also switch to **Offline Mock Mode** in the same modal to preview the UI without calling the backend.)*

2. **Place an Order (Customer Flow)**
   - Browse `/restaurants` → pick a restaurant → add dishes to your cart → go to `/checkout`.
   - Select a saved Bengaluru delivery address and a mock payment method (`Mock UPI Instant` or `Mock Credit / Debit Card`), then click **Place Order**.
   - You'll be redirected to `/track/:orderId`.

3. **Confirm Payment via Signed Webhook (M6 Gate)**
   - Because orders stay `PLACED` until verified by a signed HMAC-SHA256 webhook (`POST /api/payments/webhook`), the tracking page displays the **Payment Pending (M6 Gate)** bar.
   - Enter the deployment webhook secret (never saved in the browser; for the eval/test deployment see the sample `curl` webhook below) and click **Confirm via Webhook** to move the order to `CONFIRMED`.

4. **Prepare & Trigger Dispatch (Kitchen Partner Flow)**
   - Switch role to **Kitchen Partner** (`/restaurant/orders`).
   - Click **Start Preparing** (or **Mark Ready** directly) and then **Mark Ready for Pickup**.
   - Marking the order ready enqueues an async dispatch job via the PostgreSQL outbox → BullMQ worker.

5. **Accept Offer & Stream GPS (Rider Flow)**
   - Switch role to **Rider** (`/rider`).
   - Your sandbox rider automatically emits 5s GPS pings/heartbeats and polls offers (you can also tap **Refresh Offers**, **Heartbeat**, or send a manual location ping).
   - Accept the incoming dispatch offer before its 30s expiry window, then advance pickup and delivery on `/rider/delivery`.

6. **Watch Live SSE Tracking & Ask Grounded AI Support**
   - Return to `/track/:orderId` to watch the **SSE Live** badge, street route, moving rider marker, and phase-aware ETA update in real time.
   - Click **AI Order Support** and ask *"Where is my order?"* or *"Why is it delayed?"* — answers are grounded strictly in live read-only backend tool calls.

### Sandbox Role & Route Cheat Sheet

| Role | Routes | What You Can Test |
| :--- | :--- | :--- |
| **Customer** | `/`, `/restaurants`, `/checkout`, `/orders`, `/track/:orderId` | Discovery, idempotent checkout, signed webhook confirmation, live SSE map tracking, grounded AI Support |
| **Kitchen Partner** | `/restaurant`, `/restaurant/orders`, `/restaurant/menu` | Incoming order queue, `Start Preparing` → `Mark Ready for Pickup` async dispatch trigger, menu management |
| **Rider** | `/rider`, `/rider/delivery`, `/rider/history` | Online availability, 5s GPS pings & heartbeat, 30s dispatch offer acceptance, pickup → delivery progression |
| **Ops Control Tower** | `/admin`, `/admin/dispatch`, `/admin/analytics` | Fleet overview, dispatch & surge monitoring *(note: `/api/eval/actors` provisions Customer, Kitchen & Rider; full admin delay analytics requires signing in with an `ADMIN` account via the **Sign In** tab)* |

---

## Live Production Benchmark

<img src="docs/images/animated-metrics-strip.svg" alt="Animated live production benchmark metrics" width="100%" />

<br />

Executed via `npm run simulate` against both the **public Railway production deployment** (`300 orders · 100 moving riders · 120s`) and local Docker PostgreSQL 17 + Redis 7 (`200 orders · 100 moving riders · 120s`):

| Metric | Live Railway (`300` orders) | Local Docker (`200` orders) | Target |
| :--- | :---: | :---: | :---: |
| **Orders Created / Paid / Ready** | **300 / 300 / 300** | **200 / 200 / 200** | 100% |
| **Orders Assigned / Delivered** | **300 / 300** | **205 / 205**\* | 100% |
| **Double Assignments** | **0** | **0** | **0** |
| **Capacity Violations** | **0** (`maxConcurrent: 2`) | **0** (`maxConcurrent: 2`) | **0** |
| **GPS Pings Sent / Failed** | **2,470 / 0** | **2,641 / 0** | 0% loss |
| **HTTP / Webhook Errors** | **0** | **0** | 0 |
| **End-to-End Dispatch Latency**\*\* | **p50 4.7s · p95 10.5s · p99 18.0s** | **p50 4.5s · p95 7.6s · p99 8.8s** | Seconds |
| **In-Worker Offer Latency (Live)** | **`319ms`** | `< 1s` | Sub-second |

<sub>\* Local run includes **5 previously stuck `READY_FOR_PICKUP` orders** automatically rescued and delivered by the retry/reconciliation worker the instant riders came online.<br>\*\* Measured across public HTTPS including the 2s outbox poll interval and 5s rider offer-polling interval in the simulator.</sub>

<details>
<summary><b>View Full 27 / 27 Live Rubric Verification Log (Railway)</b></summary>

```text
PASS [API/Health]      Health check PG+Redis — HTTP 200
PASS [API/Docs]        Swagger UI & OpenAPI 3.0.3 — paths=12
PASS [EvalHook]        POST /api/eval/actors — HTTP 201
PASS [M1/Auth]         Unauthenticated rejected (401) w/ consistent error — HTTP 401 code=MISSING_TOKEN
PASS [M1/Auth]         Wrong role rejected (403) — HTTP 403
PASS [M2/Idempotency]  Concurrent duplicate POST /api/orders -> 1 order — sameId=true
PASS [M2/Idempotency]  Reused key w/ different payload -> 409 — HTTP 409
PASS [M1/Auth]         Cross-customer GET /api/orders/:id -> 403 — HTTP 403
PASS [M2/StateMachine] Illegal PLACED->DELIVERED -> 409 — HTTP 409
PASS [M6/Payments]     Unpaid ACCEPTED rejected -> 402 — HTTP 402
PASS [M6/Payments]     Missing X-Signature -> 401 — HTTP 401
PASS [M6/Payments]     Forged secret -> 401 — HTTP 401
PASS [M6/Payments]     Tampered body -> 401 — HTTP 401
PASS [M6/Payments]     Expired timestamp (replay) -> 401 — HTTP 401
PASS [M6/Payments]     Amount mismatch -> 400 — HTTP 400
PASS [M6/Payments]     Valid signed webhook -> CONFIRMED — HTTP 200 status=CONFIRMED
PASS [M6/Payments]     Replayed duplicate webhook -> idempotent — HTTP 200 duplicate=true
PASS [M3/Locations]    Invalid coords rejected -> 400 — HTTP 400
PASS [M3/Locations]    Fresh GPS ping accepted & stale out-of-order dropped — staleIgnored=true
PASS [M4/Dispatch]     Async worker offered READY order — latency=319ms
PASS [M4/Dispatch]     Other rider cannot hijack offer -> 403 — HTTP 403
PASS [M4/Dispatch]     Concurrent double-accept -> [200, 409] — statuses=[200,409]
PASS [M4/Capacity]     Capacity=1 rider excluded; order2 routed to free rider — violatedCap=false
PASS [M5/SSE]          Live SSE snapshot + location_updated with ETA — snapshot=true loc+eta=true
PASS [M2/StateMachine] Full lifecycle PICKED_UP->DELIVERED & terminal locked — terminal=409
PASS [M7/AI]           Grounded AI support reflects DELIVERED via tool calls — HTTP 200
PASS [Bonus/Surge]     Live zone surge multiplier & radius — level=NORMAL mult=1 radius=5km

=== LIVE RUBRIC SUITE SUMMARY: 27/27 PASSED ===
```

</details>

<img src="docs/images/animated-divider.svg" alt="" width="100%" />

## Live Animated Dispatch Radar

<img src="docs/images/animated-dispatch-pulse.svg" alt="Animated dispatch radar and async queue pipeline" width="100%" />

---

## Quick Navigation

| Section | What You'll Find |
| :--- | :--- |
| **[Live Frontend & Sandbox Guide](#live-frontend--test-sandbox-guide)** | Try the deployed web app with 1-click Customer, Kitchen & Rider sandbox actors |
| **[Product → Flow → Code Map](#product--flow--code-mapping)** | Trace every requirement (M1–M7, G1–G2, Bonus) straight to its flow & source file |
| **[Visual Flow Gallery](#visual-flow-gallery)** | 7 crisp product, architecture, concurrency, tracking, batching/surge & AI diagrams |
| **[API Contract (`/api/*`)](#api-contract-api)** | Every required route, eval hook, signed webhook example & SSE event stream |
| **[Bonus Features (+30)](#bonus-features-30)** | Route-aware 2-order batching, surge-aware radius expansion & layered rate limiting |
| **[Walkthrough Q&A](#walkthrough-qa)** | Exact answers to double assignment, late accepts & 50K/day GPS write scaling |
| **[Quick Start, Docker & Cloud](#quick-start-local)** | Local setup, multi-stage Docker image, Railway / Render / Azure guides |
| **[Testing & Simulator](#testing--simulator)** | 41 Jest suites (242 tests) + 300-order / 100-rider load generator |
| **[Feature Status](#feature-status)** | Complete status checklist for M1–M7, G1–G2, and Bonus features |
| **[AI Usage Log](#ai-usage-log)** | Transparent log of AI-assisted tooling used during build and verification |

---

## Product → Flow → Code Mapping

| Requirement | User / Product Capability | Core Guarantee | Endpoint(s) | Visual Flow | Source Module(s) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **M1 · Auth & Roles** | Customer, Restaurant, Rider, Admin sign-in | JWT access + rotating refresh + Zod + uniform errors | `/api/v1/auth/*` | [Architecture](#1-system-architecture) | [`auth/`](src/modules/auth/), [`middleware/`](src/middleware/) |
| **M2 · State Machine** | Strictly legal order transitions | `Idempotency-Key` dedupe; illegal jumps `409` | `POST /api/orders`, `POST /api/orders/:id/status` | [Lifecycle](#2-order-lifecycle-idempotency--payment-gate) | [`order.state-machine.ts`](src/modules/orders/order.state-machine.ts), [`order.service.ts`](src/modules/orders/order.service.ts) |
| **M3 · Rider Locations** | High-frequency 5s GPS pings | Atomic Redis Lua; silent `> 60s` ⇒ offline | `POST /api/riders/:id/location` | [Tracking](#5-realtime-gps--sse-tracking-pipeline) | [`location-ingestion.service.ts`](src/modules/tracking/location-ingestion.service.ts) |
| **M4 · Async Dispatch** | Nearest free rider offered `READY` order | **0 double assign**, per-rider `capacity`, 30s expiry | `GET /api/riders/:id/offers`, `POST .../accept` | [Dispatch](#3-safe-concurrent-dispatch-flow) | [`dispatch/`](src/modules/dispatch/), [`delivery-offer.service.ts`](src/modules/dispatch/delivery-offer.service.ts) |
| **M5 · Live Tracking** | Customer sees rider move live + ETA | Redis Pub/Sub SSE + 50-event `Last-Event-ID` replay | `GET /api/orders/:id/track` | [Tracking](#5-realtime-gps--sse-tracking-pipeline) | [`sse-hub.service.ts`](src/modules/tracking/sse/sse-hub.service.ts), [`eta.service.ts`](src/modules/tracking/eta.service.ts) |
| **M6 · Payments** | Signed webhook confirms order before accept | Raw HMAC-SHA256 (`t=,v1=`), ±300s replay, `402` gate | `POST /api/payments/webhook` | [Lifecycle](#2-order-lifecycle-idempotency--payment-gate) | [`timestamped-signature.service.ts`](src/modules/payments/webhooks/timestamped-signature.service.ts), [`eval-webhook.service.ts`](src/modules/payments/webhooks/eval-webhook.service.ts) |
| **M7 · AI Support** | *"Where is my order?"* / *"Why is it late?"* | 4 read-only tools + forced grounding + SLA fallback | `POST /api/support/ask`, `/api/v1/support/delays/*` | [AI Support](#6-grounded-ai-support--delay-intelligence) | [`ai-support.service.ts`](src/modules/support/ai/ai-support.service.ts), [`delay-classifier.service.ts`](src/modules/support/delay-intelligence/delay-classifier.service.ts) |
| **G1 · Race Tests** | Automated concurrency & contract tests | Proves idempotency, capacity & webhook safety | `npm test` | [Dispatch](#3-safe-concurrent-dispatch-flow) | [`eval-contract-and-races.test.ts`](tests/eval-contract-and-races.test.ts), [`dispatch-e2e.test.ts`](tests/dispatch-e2e.test.ts) |
| **G2 · Simulator** | 200–300 orders & 100 moving riders | Checks 0 double assigns, capacity & p50/p95/p99 | `npm run simulate` | [Benchmark](#live-production-benchmark) | [`scripts/simulator.ts`](scripts/simulator.ts) |
| **Bonus · Batching** | Pair 2 orders on one route | Same-restaurant bonus, detour `≤ 2.5 km` | Internal dispatch engine | [Batch & Surge](#4-route-aware-batching--surge-radius-expansion) | [`batching.service.ts`](src/modules/dispatch/batching.service.ts) |
| **Bonus · Surge** | Demand/supply multiplier & radius expansion | `5 → 7 → 9 → 12 km` + surge detour boost | `GET /api/dispatch/surge?lat=&lng=` | [Batch & Surge](#4-route-aware-batching--surge-radius-expansion) | [`surge.service.ts`](src/modules/dispatch/surge.service.ts) |
| **Bonus · Rate Limit** | Layered abuse protection | Skips GPS pings, webhooks & eval simulator traffic | All `/api/*` | [Architecture](#1-system-architecture) | [`rate-limiter.ts`](src/middleware/rate-limiter.ts) |

<img src="docs/images/animated-divider.svg" alt="" width="100%" />

## Visual Flow Gallery

### Product Hero Overview
![Tomato Live Hero Banner](docs/images/hero-banner.jpg)

---

### 1. System Architecture
> Modular monolith separating synchronous HTTP/SSE traffic from async BullMQ/outbox workers. PostgreSQL guarantees transactional truth; Redis powers sub-millisecond geospatial queries, presence TTLs, and Pub/Sub tracking fan-out.

![Tomato Live System Architecture](docs/images/architecture-overview.jpg)

---

### 2. Order Lifecycle, Idempotency & Payment Gate
> Strict state transition table supporting both `CONFIRMED → PREPARING → READY` and direct `ACCEPTED → READY` flows. Protected by canonical SHA-256 `Idempotency-Key` deduplication, sorted deadlock-free stock decrements, and raw-body HMAC-SHA256 webhook verification with ±300s replay protection.

![Tomato Live Order Lifecycle, Idempotency & Payment Security Flow](docs/images/order-lifecycle-payment-flow.jpg)

---

### 3. Safe Concurrent Dispatch Flow
> Marking an order `READY` never triggers dispatch inside the HTTP request. An outbox worker relays jobs to BullMQ; parallel workers compete safely behind `orders → rider_profiles` row locks, optimistic CAS updates, and a PostgreSQL partial unique index. Late accepts after 30s atomically commit `EXPIRED` + `REDISPATCH_ORDER`.

![Tomato Live Safe Concurrent Dispatch Flow](docs/images/dispatch-concurrency-flow.jpg)

---

### 4. Route-Aware Batching & Surge Radius Expansion
> **Bonus (+30):** Pairs up to 2 orders along the same delivery corridor (rewarding same-restaurant pickups and rejecting high-detour cross-town pairs), while live zone demand/supply ratios dynamically expand search radius from `5 km` (`1.0x`) up to `12 km` (`2.0x`).

![Tomato Live Route-Aware Batching & Surge Radius Expansion](docs/images/batching-surge-visual.jpg)

---

### 5. Realtime GPS & SSE Tracking Pipeline
> Every 5s rider GPS ping executes **one atomic Redis Lua script** (drops stale out-of-order timestamps + `GEOADD` + 60s heartbeat TTL + telemetry hash). Hot tracking updates compute phase-aware ETA and fan out over Redis Pub/Sub (50-event replay buffer); cold breadcrumbs persist to PostgreSQL only every **15s or 50m**.

![Tomato Live Realtime GPS & SSE Tracking Pipeline](docs/images/realtime-tracking-pipeline.jpg)

---

### 6. Grounded AI Support & Delay Intelligence
> Customer support executes **4 read-only, caller-scoped backend tools** protected by a forced grounding gate — **zero invented statuses**. Admin delay intelligence pairs deterministic SLA rules with LLM root-cause classification anchored against backend evidence (automatic fallback on timeout/error).

![Tomato Live Grounded AI Support & Delay Intelligence](docs/images/ai-support-grounding-flow.jpg)

<img src="docs/images/animated-divider.svg" alt="" width="100%" />

## Bonus Features (+30)

<table>
<tr>
<td width="33%" valign="top">

### Route-Aware Batching
- Evaluates riders holding **1 active order** with spare capacity.
- Pickup proximity cap: `≤ 2.0 km`
- Dropoff proximity cap: `≤ 3.5 km`
- Worst-case detour cap: `≤ 2.5 km`
- Compares optimal stop sequences (`P1→P2→D1→D2` vs `P1→P2→D2→D1`).
- Rewards same-restaurant pickups (`-0.6 km` score bonus).

</td>
<td width="33%" valign="top">

### Surge-Aware Dispatch
- Live zone ratio: `unassigned READY ÷ active GPS riders`
- 🟢 `NORMAL` (`<1.0`): `1.0x` · `5 km`
- 🔵 `ELEVATED` (`≥1.0`): `1.25x` · `7 km` · `+0.5 km` detour
- 🟠 `HIGH` (`≥1.5`): `1.5x` · `9 km` · `+1.0 km` detour
- 🔴 `CRITICAL` (`≥2.5`): `2.0x` · `12 km` · `+1.5 km` detour
- Live API: `GET /api/dispatch/surge?lat=&lng=`

</td>
<td width="33%" valign="top">

### Layered Rate Limiting
- Global IP cap: `300 / 15m`
- Auth login/register: `10 / 15m`
- Refresh / logout: `60 / 15m`
- SSE stream tickets: `30 / min`
- AI support asks: `15 / min`
- Per-rider GPS pings: `60 / min` *(12× headroom over 5s pings)*
- GPS, webhooks & eval traffic bypass IP-wide caps.

</td>
</tr>
</table>

---

## API Contract (`/api/*`)

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/eval/actors` | `ENABLE_EVAL_HOOKS=true` | Provisions riders (seeded in Redis GEO + 60s heartbeat), restaurants (with default menu item), and customers with JWTs |
| `POST` | `/api/orders` | `CUSTOMER` + `Idempotency-Key` | Creates an order idempotently (camelCase & snake_case); returns flat JSON `{ id, status, total, ... }` |
| `GET` | `/api/orders/:id` | Owner / Restaurant / Rider / Admin | Fetches order details including `id`, `status`, `total`, items, and audit history |
| `POST` | `/api/orders/:id/status` | Role & ownership checked | Maps `ACCEPTED`, `READY`, `PICKED_UP`, `DELIVERED`, `CANCELLED`, `REJECTED` (+ internal enums); enforces `402` if unpaid |
| `POST` | `/api/riders/:id/location` | `RIDER` / `ADMIN` | Ingests GPS ping (`lat`/`lng` or `latitude`/`longitude`) via atomic Redis Lua |
| `GET` | `/api/riders/:id/offers` | `RIDER` / `ADMIN` | Returns `{ "offers": [{ "offer_id", "order_id", "status", "expires_at" }] }` |
| `POST` | `/api/riders/:id/offers/:offerId/accept` | `RIDER` | Atomically assigns order under row locks + CAS |
| `GET` | `/api/orders/:id/track` | Bearer JWT or `?ticket=` | Live SSE stream (`text/event-stream`) with rider location, status & dynamic ETA |
| `POST` | `/api/payments/webhook` | `X-Signature` HMAC-SHA256 | Raw-body verified (`t=<unix>,v1=<hex>`), ±300s replay window, DB idempotency |
| `GET` | `/api/dispatch/surge?lat=&lng=` | Authenticated | Live zone demand/supply ratio, surge level, multiplier & dynamic radius |
| `POST` | `/api/support/ask` | `CUSTOMER` | Grounded AI answer built strictly from live order/delivery tool calls |
| `GET` | `/api/v1/health` | Public | Container liveness & readiness probe (checks PG + Redis) |
| `GET` | `/docs` | Public | Interactive Swagger UI (OpenAPI 3.0.3) |

*(Additional versioned endpoints for auth, restaurants, menus, payment initiation, SSE stream tickets, location history, active deliveries, and ops delay analytics live under `/api/v1/*`.)*

<details>
<summary><b>Sample Signed Payment Webhook (`curl`)</b></summary>

```bash
TS=$(date +%s)
BODY='{"id":"evt_001","type":"payment.succeeded","data":{"order_id":"<ORDER_UUID>","amount":25000}}'
SIG=$(printf "%s.%s" "$TS" "$BODY" | openssl dgst -sha256 -hmac "whsec_aiopen_r2_test" | awk '{print $2}')

curl -X POST https://respectful-forgiveness-production-f15da0db.up.railway.app/api/payments/webhook \
  -H "Content-Type: application/json" \
  -H "X-Signature: t=${TS},v1=${SIG}" \
  -d "$BODY"
```

</details>

<details>
<summary><b>Sample Live SSE Stream Frames (`GET /api/orders/:id/track`)</b></summary>

```text
id: 1
event: tracking.snapshot
data: {"orderId":"...","orderStatus":"READY_FOR_PICKUP","delivery":{"status":"ASSIGNED"},...}

id: 2
event: rider.location_updated
data: {"latitude":12.9742,"longitude":77.5981,"speedMps":8,"eta":{"minutes":6,"distanceKm":1.42,"phase":"TO_CUSTOMER"}}

id: 3
event: tracking.completed
data: {"orderId":"...","orderStatus":"DELIVERED","deliveryStatus":"DELIVERED"}
```

- Authenticate via `Authorization: Bearer <jwt>` or single-use `?ticket=` (`POST /api/v1/tracking/orders/:orderId/stream-ticket`).
- Reconnect cleanly with `Last-Event-ID` backed by a 50-event Redis replay buffer.

</details>

<details>
<summary><b>Sample Grounded AI Support Response (`POST /api/support/ask`)</b></summary>

```json
{
  "success": true,
  "answer": "Your order has just been placed and is still in the early stage; it has not yet been confirmed or started preparing. No rider has been assigned for delivery yet, and the live location of a rider is currently unavailable.",
  "orderId": "3a88e231-933b-4c8e-b3c6-63988c251f82",
  "sources": ["order_timeline", "delivery_status", "delivery_eta"],
  "grounded": true,
  "meta": {
    "toolsCalled": ["get_order_timeline", "get_delivery_status", "get_delivery_eta"],
    "unavailableData": ["preparation_start_timestamp", "delivery_eta"]
  }
}
```

</details>

<img src="docs/images/animated-divider.svg" alt="" width="100%" />

## Walkthrough Q&A

<details open>
<summary><b>1. How do you prevent double assignment under parallel dispatch?</b></summary>

Three independent database-level defenses:
1. Canonical `FOR UPDATE` row locking (**`orders` → `rider_profiles` → `deliveries`**) in every dispatch & accept transaction to prevent races and deadlocks.
2. Optimistic CAS update: `UPDATE orders SET "riderId" = $1 WHERE id = $2 AND "riderId" IS NULL AND status = 'READY_FOR_PICKUP'`.
3. PostgreSQL partial unique index prohibiting multiple concurrent `PENDING` (and `ACCEPTED`) offers per order.

</details>

<details open>
<summary><b>2. What happens when a rider accepts after the 30-second timeout?</b></summary>

`acceptDeliveryOffer` reads `now` **after** acquiring the `orders` and `rider_profiles` row locks. If `offer.expiresAt <= now`, it **commits** `status = EXPIRED` together with a `REDISPATCH_ORDER` outbox event (instead of rolling back), returns **`409 OFFER_EXPIRED`**, and the async worker immediately offers the order to the next nearest eligible rider. Missed delayed BullMQ jobs are automatically recovered by the 15s reconciliation sweep.

</details>

<details open>
<summary><b>3. How do location writes scale to 50,000 orders/day?</b></summary>

At peak (~2,000 riders pinging every 5s ≈ **400 writes/sec**):
- Each ping executes **one atomic Redis Lua script** (`GEOADD` + `SET EX 60` heartbeat + `HSET` meta hash), dropping strictly older out-of-order timestamps.
- PostgreSQL breadcrumb writes are throttled to at most once every **15 seconds or 50 meters moved** (cutting DB write load by 3×–10×).
- Live updates fan out over **Redis Pub/Sub** strictly to orders with active SSE listeners.

</details>

<img src="docs/images/animated-divider.svg" alt="" width="100%" />

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Runtime & Framework** | Node.js 24, TypeScript (strict ESM), Express 5 |
| **Database & ORM** | PostgreSQL 17, Prisma 7 (`@prisma/adapter-pg`, 10 versioned migrations) |
| **Geo, Cache & Realtime** | Redis 7 (`ioredis`, `GEOSEARCH`, Lua scripting, Pub/Sub, replay buffer) |
| **Async Queues & Outbox** | BullMQ (`dispatch`, `offer-expiry`) + PostgreSQL `FOR UPDATE SKIP LOCKED` outbox |
| **Docs & Validation** | OpenAPI 3.0.3 (`swagger-ui-express` at `/docs`), Zod 4 |
| **AI & Delay Intelligence** | Azure OpenAI / Microsoft Foundry (`@azure/identity`) + deterministic SLA fallback |
| **Security & Observability** | Helmet, exact CORS allowlist, `express-rate-limit`, Pino structured JSON logs |
| **Testing & Deployment** | Jest 30 + Supertest (41 suites / 242 tests), multi-stage Docker, Railway |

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

The multi-stage [Dockerfile](Dockerfile) includes embedded workers (`RUN_WORKERS=true`), optional startup migrations (`RUN_MIGRATIONS=true`), `ca-certificates`, non-root `USER node`, CRLF-safe [docker-entrypoint.sh](docker-entrypoint.sh), and a built-in `/api/v1/health` healthcheck:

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

## Testing & Simulator

```bash
# Unit tests (no DB/Redis required) — 26 suites / 148 tests
npm test -- tests/unit

# Full unit + integration + concurrency suite (stop dev server first) — 41 suites / 242 tests
npm test

# Run simulator against live Railway deployment (300 orders, 100 moving riders over 120s)
BASE_URL=https://respectful-forgiveness-production-f15da0db.up.railway.app \
PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test \
npm run simulate -- --orders 300 --riders 100 --duration 120
```

---

## Feature Status

| Area | Status | Notes |
| :--- | :---: | :--- |
| **M1 · Auth & Roles** | ✅ Done | `CUSTOMER`, `RESTAURANT`, `RIDER`, `ADMIN` JWTs, rotating refresh sessions, Zod validation, uniform errors |
| **M2 · Order State Machine & Idempotency** | ✅ Done | Legal transitions only (`409` on illegal jumps), DB-backed `Idempotency-Key` dedupe with SHA-256 payload hashing |
| **M3 · Rider Locations & Offline Detection** | ✅ Done | Atomic Redis Lua (`GEOADD` + 60s heartbeat TTL + out-of-order timestamp guard) + throttled PG breadcrumbs |
| **M4 · Async Dispatch & Concurrency Safety** | ✅ Done | Transactional outbox → BullMQ, 30s offer expiry + redispatch, row locks + CAS + partial unique indexes |
| **M5 · Live Tracking & ETA** | ✅ Done | SSE via Redis Pub/Sub (`GET /api/orders/:id/track`), 50-event `Last-Event-ID` replay, phase-aware Haversine ETA |
| **M6 · Signed Payment Webhook** | ✅ Done | Raw-body HMAC-SHA256 (`t=,v1=`), ±300s replay protection, idempotent DB event store, unpaid `402` gate |
| **M7 · Grounded AI Support & Delay Intelligence** | ✅ Done | Live Azure OpenAI tool-calling (4 read-only caller-scoped tools + forced grounding) + deterministic delay fallback |
| **G1 · Dispatch Race Integration Tests** | ✅ Done | Unit, integration, and concurrency race suites in `tests/` |
| **G2 · Load Simulator** | ✅ Done | `scripts/simulator.ts` (tested at 200 orders local & 300 orders live on Railway with 100 moving riders) |
| **Bonus · Route-Aware 2-Order Batching** | ✅ Done | Pickup/dropoff proximity & worst-case detour checks with same-restaurant bonus |
| **Bonus · Surge-Aware Assignment** | ✅ Done | Dynamic zone multiplier & radius expansion (`5 → 7 → 9 → 12 km`) at `GET /api/dispatch/surge` |
| **Bonus · Rate Limiting** | ✅ Done | Layered IP/auth/rider/SSE/AI limiters; skips eval simulator routes when `ENABLE_EVAL_HOOKS=true` |

### Test Logins & Actor Provisioning

No static shared passwords are committed to this repository. Instead, you can obtain working accounts in two ways:
- **Recommended (Eval & Sandbox):** Call `POST /api/eval/actors` (enabled on the test deployment via `ENABLE_EVAL_HOOKS=true`) or click **Start 1-Click Live Sandbox** in the web app to mint fresh `CUSTOMER`, `RESTAURANT` (with default menu item), and `RIDER` (seeded online in Redis GEO) accounts with real JWT tokens.
- **Standard Auth Flow:** Register and sign in for any role via `POST /api/v1/auth/register` and `POST /api/v1/auth/login`. *(Ops delay analytics endpoints under `/api/v1/support/delays/*` require an `ADMIN` account.)*

---

## AI Usage Log

| Stage | How AI Was Used | Verification & Ownership |
| :--- | :--- | :--- |
| **Architecture & Planning** | Reviewed design trade-offs (outbox vs direct dispatch, Redis Lua GPS ingestion, canonical lock ordering) and API contract edge cases | Architecture decisions, lock ordering, and database constraints verified against Prisma migrations and tests |
| **Documentation & Diagrams** | Drafted and refined `README.md`, `ARCHITECTURE.md`, and pre-submission checklists (including trade-offs and feature status tables) | Audited every documented endpoint, env flag, and benchmark claim directly against source code and live Railway probes |
| **Pre-Submission Review** | Audited repo against rubric, git history for secrets, live Railway endpoints (`eval/actors`, webhook signing, AI support, dispatch race), and identified rate-limiter/root-route gaps | Applied targeted fixes and verified TypeScript build and Jest unit test suite |

---

## Documentation Index

| Document | Contents |
| :--- | :--- |
| **[ARCHITECTURE.md](ARCHITECTURE.md)** | 18-section engineering deep dive: ER diagram, state machine, sequence flows, concurrency & deadlock proofs, batching/surge math, Redis Lua script & keyspace, ETA formula, webhook security, AI grounding, 50K/day scaling, and walkthrough Q&A |
| **[`/docs`](https://respectful-forgiveness-production-f15da0db.up.railway.app/docs)** | Live interactive Swagger UI OpenAPI 3.0.3 documentation |
| **[`/docs/openapi.json`](https://respectful-forgiveness-production-f15da0db.up.railway.app/docs/openapi.json)** | Machine-readable OpenAPI JSON specification |
| **[`Dockerfile`](Dockerfile)** | Multi-stage, multi-target production image (API, Worker, Migrator) |

<div align="center">

<img src="docs/images/animated-divider.svg" alt="" width="100%" />

<sub>Built with ❤️ for speed, correctness, and zero double assignments — <b>Tomato Live</b></sub>

</div>
