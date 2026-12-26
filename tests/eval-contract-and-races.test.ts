import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../src/app.js";
import { prisma } from "../src/config/database.js";
import { redis } from "../src/config/redis.js";
import { env } from "../src/config/env.js";
import {
    DeliveryOfferStatus,
    OrderStatus,
    RiderStatus
} from "../src/generated/prisma/enums.js";
import { RIDER_REDIS_KEYS } from "../src/modules/riders/rider.constants.js";
import { dispatchOrder } from "../src/modules/dispatch/dispatch.engine.js";
import {
    acceptDeliveryOffer,
    createDeliveryOffer
} from "../src/modules/dispatch/delivery-offer.service.js";
import { computeTimestampedWebhookSignature } from "../src/modules/payments/webhooks/timestamped-signature.service.js";

describe("Evaluation Contract & Dispatch Races (Integration)", () => {
    const origin = { lat: -52.1234, lng: 141.5678 };
    const createdOrderIds: string[] = [];
    const createdRestaurantIds: string[] = [];
    const createdUserIds: string[] = [];
    const createdProfileIds: string[] = [];

    let rider1: { id: string; profile_id: string; token: string; capacity: number };
    let rider2: { id: string; profile_id: string; token: string; capacity: number };
    let restaurant: { id: string; owner_id: string; menu_item_id: string; token: string };
    let customer: { id: string; token: string };

    function signEvalWebhook(payload: Record<string, unknown>, ts?: number, secret?: string) {
        const raw = Buffer.from(JSON.stringify(payload), "utf8");
        const sig = computeTimestampedWebhookSignature(
            raw,
            secret ?? env.PAYMENT_WEBHOOK_SECRET,
            ts ?? Math.floor(Date.now() / 1000)
        );
        return { raw, sig };
    }

    beforeAll(async () => {
        await prisma.$connect();
        await redis.connect();

        // Provision actors directly via compat service so test works regardless of ENABLE_EVAL_HOOKS env.
        const { provisionEvalActors } = await import(
            "../src/modules/compat/compat.service.js"
        );
        const actors = await provisionEvalActors({
            riders: 2,
            restaurants: 1,
            customers: 1,
            near: origin,
            rider_capacity: 1
        });

        [rider1, rider2] = actors.riders;
        [restaurant] = actors.restaurants;
        [customer] = actors.customers;

        createdRestaurantIds.push(restaurant.id);
        createdUserIds.push(
            rider1.id,
            rider2.id,
            restaurant.owner_id,
            customer.id
        );
        createdProfileIds.push(rider1.profile_id, rider2.profile_id);
    });

    afterAll(async () => {
        if (createdProfileIds.length > 0) {
            await redis.zrem(RIDER_REDIS_KEYS.LOCATIONS, ...createdProfileIds);
            await redis.del(
                ...createdProfileIds.map((id) => RIDER_REDIS_KEYS.heartbeat(id))
            );
        }
        if (createdOrderIds.length > 0) {
            await prisma.outboxEvent.deleteMany({
                where: { aggregateId: { in: createdOrderIds } }
            });
            await prisma.paymentWebhookEvent.deleteMany({});
            await prisma.payment.deleteMany({
                where: { orderId: { in: createdOrderIds } }
            });
            await prisma.delivery.deleteMany({
                where: { orderId: { in: createdOrderIds } }
            });
            await prisma.deliveryOffer.deleteMany({
                where: { orderId: { in: createdOrderIds } }
            });
            await prisma.order.deleteMany({
                where: { id: { in: createdOrderIds } }
            });
        }
        if (createdUserIds.length > 0) {
            await prisma.idempotencyRecord.deleteMany({
                where: { customerId: { in: createdUserIds } }
            });
        }
        if (createdRestaurantIds.length > 0) {
            await prisma.restaurant.deleteMany({
                where: { id: { in: createdRestaurantIds } }
            });
        }
        if (createdUserIds.length > 0) {
            await prisma.user.deleteMany({
                where: { id: { in: createdUserIds } }
            });
        }
        await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    });

    async function createCompatOrder(idemKey = `race-${randomUUID()}`) {
        const res = await request(app)
            .post("/api/orders")
            .set("Authorization", `Bearer ${customer.token}`)
            .set("Idempotency-Key", idemKey)
            .send({
                restaurant_id: restaurant.id,
                delivery_address: "10 Eval Street, Test City",
                dropoff: { lat: origin.lat + 0.01, lng: origin.lng + 0.01 },
                items: [{ menu_item_id: restaurant.menu_item_id, quantity: 1 }]
            });
        expect(res.status).toBe(201);
        expect(res.body).toHaveProperty("id");
        expect(res.body).toHaveProperty("status", "PLACED");
        expect(res.body).toHaveProperty("total");
        if (!createdOrderIds.includes(res.body.id)) {
            createdOrderIds.push(res.body.id);
        }
        return res;
    }

    it("deduplicates concurrent idempotent POST /api/orders requests", async () => {
        const idemKey = `idem-race-${randomUUID()}`;
        const [a, b] = await Promise.all([
            createCompatOrder(idemKey),
            createCompatOrder(idemKey)
        ]);
        expect(a.body.id).toBe(b.body.id);
    });

    it("enforces M6 payment check and rejects forged/replayed/tampered webhooks", async () => {
        const orderRes = await createCompatOrder();
        const orderId = orderRes.body.id as string;
        const total = orderRes.body.total as number;

        // Unpaid order cannot be ACCEPTED
        const unpaidAccept = await request(app)
            .post(`/api/orders/${orderId}/status`)
            .set("Authorization", `Bearer ${restaurant.token}`)
            .send({ status: "ACCEPTED" });
        expect(unpaidAccept.status).toBe(402);

        // Illegal jump PLACED -> DELIVERED rejected
        const badJump = await request(app)
            .post(`/api/orders/${orderId}/status`)
            .set("Authorization", `Bearer ${restaurant.token}`)
            .send({ status: "DELIVERED" });
        expect(badJump.status).toBe(409);

        const eventBody = {
            id: `evt_${randomUUID()}`,
            type: "payment.succeeded",
            data: { order_id: orderId, amount: total }
        };

        // Forged secret -> 401
        const forged = signEvalWebhook(eventBody, undefined, "wrong_secret_123456");
        const forgedRes = await request(app)
            .post("/api/payments/webhook")
            .set("Content-Type", "application/json")
            .set("X-Signature", forged.sig)
            .send(forged.raw.toString("utf8"));
        expect(forgedRes.status).toBe(401);

        // Expired timestamp -> 401
        const stale = signEvalWebhook(eventBody, Math.floor(Date.now() / 1000) - 600);
        const staleRes = await request(app)
            .post("/api/payments/webhook")
            .set("Content-Type", "application/json")
            .set("X-Signature", stale.sig)
            .send(stale.raw.toString("utf8"));
        expect(staleRes.status).toBe(401);

        // Valid webhook confirms order
        const valid = signEvalWebhook(eventBody);
        const okRes = await request(app)
            .post("/api/payments/webhook")
            .set("Content-Type", "application/json")
            .set("X-Signature", valid.sig)
            .send(valid.raw.toString("utf8"));
        expect(okRes.status).toBe(200);
        expect(okRes.body.status).toBe("PROCESSED");
        expect(okRes.body.order_status).toBe(OrderStatus.CONFIRMED);

        // Replayed identical event -> idempotent 200 duplicate
        const replayRes = await request(app)
            .post("/api/payments/webhook")
            .set("Content-Type", "application/json")
            .set("X-Signature", valid.sig)
            .send(valid.raw.toString("utf8"));
        expect(replayRes.status).toBe(200);
        expect(replayRes.body.duplicate).toBe(true);
    });

    it("prevents double assignment under parallel dispatch and enforces rider capacity=1", async () => {
        const o1 = (await createCompatOrder()).body;
        const o2 = (await createCompatOrder()).body;

        // Mark both PAID then READY via direct DB/webhook flow
        for (const order of [o1, o2]) {
            const body = {
                id: `evt_${randomUUID()}`,
                type: "payment.succeeded",
                data: { order_id: order.id, amount: order.total }
            };
            const { raw, sig } = signEvalWebhook(body);
            await request(app)
                .post("/api/payments/webhook")
                .set("Content-Type", "application/json")
                .set("X-Signature", sig)
                .send(raw.toString("utf8"));

            const readyRes = await request(app)
                .post(`/api/orders/${order.id}/status`)
                .set("Authorization", `Bearer ${restaurant.token}`)
                .send({ status: "READY" });
            expect(readyRes.status).toBe(200);
        }

        // Parallel dispatch for o1 must create at most 1 PENDING offer
        const dispatchResults = await Promise.all([
            dispatchOrder(o1.id),
            dispatchOrder(o1.id),
            dispatchOrder(o1.id),
            dispatchOrder(o1.id)
        ]);
        const successes = dispatchResults.filter((r) => r.dispatched);
        expect(successes.length).toBe(1);

        const pendingOffers = await prisma.deliveryOffer.findMany({
            where: { orderId: o1.id, status: DeliveryOfferStatus.PENDING }
        });
        expect(pendingOffers.length).toBe(1);

        // Double-accept race on the same offer
        const winningOffer = pendingOffers[0];
        const acceptActor =
            winningOffer.riderId === rider1.id ? rider1 : rider2;
        const [acc1, acc2] = await Promise.allSettled([
            request(app)
                .post(`/api/riders/${acceptActor.id}/offers/${winningOffer.id}/accept`)
                .set("Authorization", `Bearer ${acceptActor.token}`),
            request(app)
                .post(`/api/riders/${acceptActor.id}/offers/${winningOffer.id}/accept`)
                .set("Authorization", `Bearer ${acceptActor.token}`)
        ]);
        const statuses = [acc1, acc2]
            .filter((r): r is PromiseFulfilledResult<request.Response> => r.status === "fulfilled")
            .map((r) => r.value.status)
            .sort();
        expect(statuses).toEqual([200, 409]);

        // Capacity=1 rider cannot be assigned o2 while holding o1
        await expect(
            createDeliveryOffer({ orderId: o2.id, riderId: acceptActor.id })
        ).rejects.toMatchObject({ statusCode: 409 });

        // Late accept after expiry returns 409 OFFER_EXPIRED.
        // Reuse any pending offer created by a background worker, or create one directly.
        const otherRider = acceptActor.id === rider1.id ? rider2 : rider1;
        await prisma.riderProfile.update({
            where: { id: otherRider.profile_id },
            data: { status: RiderStatus.AVAILABLE }
        });
        const existingO2Offer = await prisma.deliveryOffer.findFirst({
            where: { orderId: o2.id, status: DeliveryOfferStatus.PENDING }
        });
        const lateOffer =
            existingO2Offer ??
            (await createDeliveryOffer({
                orderId: o2.id,
                riderId: otherRider.id
            }));
        await prisma.deliveryOffer.update({
            where: { id: lateOffer.id },
            data: { expiresAt: new Date(Date.now() - 5000) }
        });
        await expect(
            acceptDeliveryOffer({
                offerId: lateOffer.id,
                actor: { id: lateOffer.riderId, role: "RIDER" }
            })
        ).rejects.toMatchObject({ statusCode: 409, code: "OFFER_EXPIRED" });
    });

    it("serves OpenAPI docs at /docs and /docs/openapi.json", async () => {
        const specRes = await request(app).get("/docs/openapi.json");
        expect(specRes.status).toBe(200);
        expect(specRes.body.openapi).toBe("3.0.3");
        expect(specRes.body.paths).toHaveProperty("/api/orders");
        expect(specRes.body.paths).toHaveProperty("/api/payments/webhook");
        expect(specRes.body.paths).toHaveProperty("/api/eval/actors");

        const uiRes = await request(app).get("/docs/");
        expect(uiRes.status).toBe(200);
        expect(uiRes.text).toContain("Tomato Live API Docs");
    });
});
