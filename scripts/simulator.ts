import { createHmac, randomUUID } from "node:crypto";

/**
 * Tomato Live load & dispatch simulator (G2).
 *
 * Usage:
 *   BASE_URL=http://localhost:5000 PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test npm run simulate
 *   npm run simulate -- --orders 300 --riders 100 --restaurants 10 --customers 50 --duration 120
 */

interface Config {
    baseUrl: string;
    webhookSecret: string;
    orders: number;
    riders: number;
    restaurants: number;
    customers: number;
    riderCapacity: number;
    durationSec: number;
    centerLat: number;
    centerLng: number;
}

function parseArg(name: string, fallback: string): string {
    const idx = process.argv.indexOf(`--${name}`);
    if (idx !== -1 && process.argv[idx + 1]) {
        return process.argv[idx + 1];
    }
    return fallback;
}

function loadConfig(): Config {
    return {
        baseUrl: parseArg(
            "url",
            process.env.BASE_URL ?? "http://localhost:5000"
        ).replace(/\/+$/, ""),
        webhookSecret:
            process.env.PAYMENT_WEBHOOK_SECRET ?? "whsec_aiopen_r2_test",
        orders: Number(parseArg("orders", "200")),
        riders: Number(parseArg("riders", "100")),
        restaurants: Number(parseArg("restaurants", "10")),
        customers: Number(parseArg("customers", "50")),
        riderCapacity: Number(parseArg("capacity", "2")),
        durationSec: Number(parseArg("duration", "120")),
        centerLat: Number(parseArg("lat", "12.9716")),
        centerLng: Number(parseArg("lng", "77.5946"))
    };
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function signWebhook(rawBody: string, secret: string): string {
    const ts = Math.floor(Date.now() / 1000);
    const sig = createHmac("sha256", secret)
        .update(`${ts}.${rawBody}`)
        .digest("hex");
    return `t=${ts},v1=${sig}`;
}

function percentile(values: number[], p: number): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const idx = Math.min(
        sorted.length - 1,
        Math.ceil((p / 100) * sorted.length) - 1
    );
    return Math.round(sorted[idx]);
}

async function jsonFetch<T>(
    url: string,
    init: RequestInit = {}
): Promise<{ status: number; body: T; ok: boolean }> {
    const res = await fetch(url, init);
    const text = await res.text();
    let parsed: unknown = null;
    try {
        parsed = text ? JSON.parse(text) : null;
    } catch {
        parsed = { raw: text };
    }
    return { status: res.status, body: parsed as T, ok: res.ok };
}

interface ActorRider {
    id: string;
    token: string;
    capacity: number;
    lat: number;
    lng: number;
    activeOrders: Set<string>;
    maxObservedConcurrent: number;
}

interface ActorRestaurant {
    id: string;
    menu_item_id: string;
    token: string;
}

interface ActorCustomer {
    id: string;
    token: string;
}

async function main(): Promise<void> {
    const cfg = loadConfig();
    console.log("Starting Tomato Live simulator with config:", cfg);

    // 1. Provision actors
    const actorsRes = await jsonFetch<{
        riders: Array<{ id: string; token: string; capacity: number }>;
        restaurants: Array<{ id: string; menu_item_id: string; token: string }>;
        customers: Array<{ id: string; token: string }>;
    }>(`${cfg.baseUrl}/api/eval/actors`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            riders: cfg.riders,
            restaurants: cfg.restaurants,
            customers: cfg.customers,
            near: { lat: cfg.centerLat, lng: cfg.centerLng },
            rider_capacity: cfg.riderCapacity
        })
    });

    if (!actorsRes.ok) {
        throw new Error(
            `Failed to provision actors (HTTP ${actorsRes.status}): ${JSON.stringify(actorsRes.body)}`
        );
    }

    const riders: ActorRider[] = actorsRes.body.riders.map((r, i) => ({
        ...r,
        lat: cfg.centerLat + ((i % 10) - 5) * 0.002,
        lng: cfg.centerLng + (Math.floor(i / 10) - 5) * 0.002,
        activeOrders: new Set(),
        maxObservedConcurrent: 0
    }));
    const restaurants: ActorRestaurant[] = actorsRes.body.restaurants;
    const customers: ActorCustomer[] = actorsRes.body.customers;

    const assignedByOrder = new Map<string, string>();
    const readyAtByOrder = new Map<string, number>();
    const dispatchLatenciesMs: number[] = [];

    let ordersCreated = 0;
    let ordersPaid = 0;
    let ordersReady = 0;
    let ordersAssigned = 0;
    let ordersDelivered = 0;
    let doubleAssignments = 0;
    let capacityViolations = 0;
    let locationPingsSent = 0;
    let locationPingsFailed = 0;
    let errors = 0;
    let stopped = false;

    // 2. Start rider movement & offer-accept loops (GPS ping every 5s)
    const riderLoops = riders.map(async (rider, idx) => {
        await sleep((idx % 20) * 150);
        let tick = 0;
        while (!stopped) {
            // Move rider gently in a city loop
            const angle = (tick * 0.25 + idx) % (Math.PI * 2);
            rider.lat += Math.sin(angle) * 0.00035;
            rider.lng += Math.cos(angle) * 0.00035;
            tick += 1;

            const ping = await jsonFetch(`${cfg.baseUrl}/api/riders/${rider.id}/location`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${rider.token}`
                },
                body: JSON.stringify({
                    lat: rider.lat,
                    lng: rider.lng,
                    speed_mps: 6.5,
                    heading: Math.round(((angle * 180) / Math.PI + 360) % 360)
                })
            });
            locationPingsSent += 1;
            if (!ping.ok) locationPingsFailed += 1;

            // Check & accept any pending offers
            const offersRes = await jsonFetch<{
                offers: Array<{ offer_id: string; order_id: string }>;
            }>(`${cfg.baseUrl}/api/riders/${rider.id}/offers`, {
                headers: { Authorization: `Bearer ${rider.token}` }
            });

            if (offersRes.ok && Array.isArray(offersRes.body?.offers)) {
                for (const offer of offersRes.body.offers) {
                    const acceptRes = await jsonFetch<{ order_id: string }>(
                        `${cfg.baseUrl}/api/riders/${rider.id}/offers/${offer.offer_id}/accept`,
                        {
                            method: "POST",
                            headers: { Authorization: `Bearer ${rider.token}` }
                        }
                    );
                    if (acceptRes.ok) {
                        const existingRider = assignedByOrder.get(offer.order_id);
                        if (existingRider && existingRider !== rider.id) {
                            doubleAssignments += 1;
                        }
                        assignedByOrder.set(offer.order_id, rider.id);
                        ordersAssigned += 1;
                        rider.activeOrders.add(offer.order_id);
                        rider.maxObservedConcurrent = Math.max(
                            rider.maxObservedConcurrent,
                            rider.activeOrders.size
                        );
                        if (rider.activeOrders.size > rider.capacity) {
                            capacityViolations += 1;
                        }

                        const readyAt = readyAtByOrder.get(offer.order_id);
                        if (readyAt) {
                            dispatchLatenciesMs.push(Date.now() - readyAt);
                        }

                        // Complete pickup -> delivery shortly after accepting
                        void (async () => {
                            await sleep(1000);
                            await jsonFetch(
                                `${cfg.baseUrl}/api/orders/${offer.order_id}/status`,
                                {
                                    method: "POST",
                                    headers: {
                                        "Content-Type": "application/json",
                                        Authorization: `Bearer ${rider.token}`
                                    },
                                    body: JSON.stringify({ status: "PICKED_UP" })
                                }
                            );
                            await sleep(1500);
                            const delRes = await jsonFetch(
                                `${cfg.baseUrl}/api/orders/${offer.order_id}/status`,
                                {
                                    method: "POST",
                                    headers: {
                                        "Content-Type": "application/json",
                                        Authorization: `Bearer ${rider.token}`
                                    },
                                    body: JSON.stringify({ status: "DELIVERED" })
                                }
                            );
                            if (delRes.ok) {
                                ordersDelivered += 1;
                                rider.activeOrders.delete(offer.order_id);
                            }
                        })();
                    }
                }
            }

            await sleep(5000);
        }
    });

    // 3. Create, pay, and ready orders spread evenly across durationSec
    const intervalMs = Math.max(50, Math.floor((cfg.durationSec * 1000) / cfg.orders));
    const orderTasks: Array<Promise<void>> = [];

    for (let i = 0; i < cfg.orders; i++) {
        const customer = customers[i % customers.length];
        const restaurant = restaurants[i % restaurants.length];
        const idemKey = `sim-${randomUUID()}`;

        const task = (async () => {
            try {
                const createRes = await jsonFetch<{
                    id: string;
                    status: string;
                    total: number;
                }>(`${cfg.baseUrl}/api/orders`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${customer.token}`,
                        "Idempotency-Key": idemKey
                    },
                    body: JSON.stringify({
                        restaurant_id: restaurant.id,
                        delivery_address: `Sim Dropoff ${i + 1}, MG Road`,
                        dropoff: {
                            lat: cfg.centerLat + ((i % 7) - 3) * 0.003,
                            lng: cfg.centerLng + ((i % 5) - 2) * 0.003
                        },
                        items: [{ menu_item_id: restaurant.menu_item_id, quantity: 1 }]
                    })
                });
                if (!createRes.ok) {
                    errors += 1;
                    return;
                }
                ordersCreated += 1;
                const order = createRes.body;

                // Pay via signed webhook
                const rawWebhook = JSON.stringify({
                    id: `sim_evt_${randomUUID()}`,
                    type: "payment.succeeded",
                    data: { order_id: order.id, amount: order.total }
                });
                const payRes = await jsonFetch(`${cfg.baseUrl}/api/payments/webhook`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "X-Signature": signWebhook(rawWebhook, cfg.webhookSecret)
                    },
                    body: rawWebhook
                });
                if (!payRes.ok) {
                    errors += 1;
                    return;
                }
                ordersPaid += 1;

                // Mark READY (triggers async outbox -> BullMQ -> dispatch)
                const readyRes = await jsonFetch(
                    `${cfg.baseUrl}/api/orders/${order.id}/status`,
                    {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            Authorization: `Bearer ${restaurant.token}`
                        },
                        body: JSON.stringify({ status: "READY" })
                    }
                );
                if (!readyRes.ok) {
                    errors += 1;
                    return;
                }
                readyAtByOrder.set(order.id, Date.now());
                ordersReady += 1;
            } catch {
                errors += 1;
            }
        })();

        orderTasks.push(task);
        await sleep(intervalMs);
    }

    await Promise.allSettled(orderTasks);

    // Allow remaining in-flight offers and deliveries to drain
    await sleep(15_000);
    stopped = true;
    await Promise.allSettled(riderLoops);

    const maxConcurrent = riders.reduce(
        (max, r) => Math.max(max, r.maxObservedConcurrent),
        0
    );

    console.log("\n=== Tomato Live Simulation Summary ===");
    console.log({
        ordersCreated,
        ordersPaid,
        ordersReady,
        ordersAssigned,
        ordersDelivered,
        doubleAssignments,
        capacityViolations,
        maxConcurrentObservedPerRider: maxConcurrent,
        locationPingsSent,
        locationPingsFailed,
        dispatchLatencyMs: {
            p50: percentile(dispatchLatenciesMs, 50),
            p95: percentile(dispatchLatenciesMs, 95),
            p99: percentile(dispatchLatenciesMs, 99)
        },
        errors
    });

    if (doubleAssignments > 0 || capacityViolations > 0) {
        process.exit(1);
    }
}

main().catch((err) => {
    console.error("Simulator failed:", err);
    process.exit(1);
});
