import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../src/app.js";
import { Prisma } from "../src/generated/prisma/client.js";
import {
    DeliveryOfferStatus,
    OrderStatus,
    OutboxStatus,
    RiderStatus,
    Role,
    UserStatus
} from "../src/generated/prisma/enums.js";
import { prisma } from "../src/config/database.js";
import { redis } from "../src/config/redis.js";
import { signAccessToken } from "../src/lib/jwt.js";
import {
    RIDER_HEARTBEAT_TTL_SECONDS,
    RIDER_REDIS_KEYS
} from "../src/modules/riders/rider.constants.js";
import { DISPATCH_EVENTS } from "../src/modules/dispatch/dispatch.constants.js";
import { dispatchOrder } from "../src/modules/dispatch/dispatch.engine.js";
import {
    acceptDeliveryOffer,
    createDeliveryOffer,
    expireDeliveryOffer
} from "../src/modules/dispatch/delivery-offer.service.js";
import {
    loggerRiderNotificationService,
    setRiderNotificationService
} from "../src/modules/dispatch/notifications/rider-notification.service.js";
import { transitionOrderStatus } from "../src/modules/orders/order.service.js";
import { processOutboxBatch } from "../src/modules/dispatch/workers/outbox.worker.js";
import { runReconciliationSweep } from "../src/modules/dispatch/workers/reconcile.worker.js";
import {
    closeDispatchQueue,
    getDispatchQueue
} from "../src/modules/dispatch/queues/dispatch.queue.js";
import {
    closeExpiryQueue,
    getExpiryQueue
} from "../src/modules/dispatch/queues/expiry.queue.js";

function issueToken(userId: string, role: Role): string {
    return signAccessToken({
        sub: userId,
        role,
        sid: randomUUID()
    }).token;
}

describe("Dispatch End-to-End Integration", () => {
    const runId = randomUUID().slice(0, 8);
    // Remote anchor so unrelated riders in Redis never interfere.
    const origin = { latitude: -55.2345, longitude: 132.6789 };

    const createdUserIds: string[] = [];
    const createdRiderProfileIds: string[] = [];
    const createdOrderIds: string[] = [];
    let ownerId = "";
    let customerId = "";
    let restaurantId = "";

    let riderA = { userId: "", profileId: "", token: "" };
    let riderB = { userId: "", profileId: "", token: "" };
    let riderC = { userId: "", profileId: "", token: "" };

    async function seedOrder(status: OrderStatus): Promise<string> {
        const order = await prisma.order.create({
            data: {
                customerId,
                restaurantId,
                totalAmountPaise: 20000,
                status,
                deliveryAddress: "42 E2E Street"
            }
        });
        createdOrderIds.push(order.id);
        return order.id;
    }

    async function setRiderLocationAndHeartbeat(
        profileId: string,
        lonOffset: number
    ): Promise<void> {
        await redis.geoadd(
            RIDER_REDIS_KEYS.LOCATIONS,
            origin.longitude + lonOffset,
            origin.latitude,
            profileId
        );
        await redis.set(
            RIDER_REDIS_KEYS.heartbeat(profileId),
            Date.now().toString(),
            "EX",
            RIDER_HEARTBEAT_TTL_SECONDS
        );
    }

    beforeAll(async () => {
        await prisma.$connect();
        await redis.connect();

        const [owner, customer, userA, userB, userC] = await Promise.all([
            prisma.user.create({
                data: {
                    name: "E2E Owner",
                    email: `e2e-owner-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RESTAURANT,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "E2E Customer",
                    email: `e2e-cust-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.CUSTOMER,
                    status: UserStatus.ACTIVE
                }
            }),
            ...["a", "b", "c"].map((label) =>
                prisma.user.create({
                    data: {
                        name: `E2E Rider ${label}`,
                        email: `e2e-rider-${label}-${runId}@example.com`,
                        passwordHash: "hashed",
                        role: Role.RIDER,
                        status: UserStatus.ACTIVE
                    }
                })
            )
        ]);

        ownerId = owner.id;
        customerId = customer.id;
        createdUserIds.push(ownerId, customerId, userA.id, userB.id, userC.id);

        const restaurant = await prisma.restaurant.create({
            data: {
                ownerId,
                name: `E2E Kitchen ${runId}`,
                address: "42 E2E Boulevard",
                latitude: origin.latitude,
                longitude: origin.longitude
            }
        });
        restaurantId = restaurant.id;

        const profiles = await Promise.all(
            [userA, userB, userC].map((user, idx) =>
                prisma.riderProfile.create({
                    data: {
                        userId: user.id,
                        licenceNumber: `LIC-E2E-${idx}-${runId}`,
                        vehicleModel: "Activa",
                        vehicleRegistration: `KA01E${idx}${runId.slice(0, 3).toUpperCase()}`,
                        status: RiderStatus.AVAILABLE
                    }
                })
            )
        );
        createdRiderProfileIds.push(...profiles.map((p) => p.id));

        riderA = { userId: userA.id, profileId: profiles[0].id, token: issueToken(userA.id, Role.RIDER) };
        riderB = { userId: userB.id, profileId: profiles[1].id, token: issueToken(userB.id, Role.RIDER) };
        riderC = { userId: userC.id, profileId: profiles[2].id, token: issueToken(userC.id, Role.RIDER) };

        // Distance order: A < B < C
        await setRiderLocationAndHeartbeat(riderA.profileId, 0.004);
        await setRiderLocationAndHeartbeat(riderB.profileId, 0.008);
        await setRiderLocationAndHeartbeat(riderC.profileId, 0.012);
    });

    afterEach(() => {
        setRiderNotificationService(loggerRiderNotificationService);
    });

    afterAll(async () => {
        if (createdOrderIds.length > 0) {
            const offers = await prisma.deliveryOffer.findMany({
                where: { orderId: { in: createdOrderIds } },
                select: { id: true }
            });
            const aggregateIds = [...createdOrderIds, ...offers.map((o) => o.id)];
            const outboxRows = await prisma.outboxEvent.findMany({
                where: { aggregateId: { in: aggregateIds } },
                select: { id: true }
            });

            // Remove any BullMQ jobs created by this test suite.
            const dispatchQueue = getDispatchQueue();
            const expiryQueue = getExpiryQueue();
            await Promise.allSettled([
                ...outboxRows.map((e) => dispatchQueue.remove(`outbox-${e.id}`)),
                ...offers.map((o) => expiryQueue.remove(`expire-${o.id}`))
            ]);

            await prisma.outboxEvent.deleteMany({
                where: { aggregateId: { in: aggregateIds } }
            });
            await prisma.orderStatusHistory.deleteMany({
                where: { orderId: { in: createdOrderIds } }
            });
            await prisma.deliveryOffer.deleteMany({
                where: { orderId: { in: createdOrderIds } }
            });
            await prisma.order.deleteMany({
                where: { id: { in: createdOrderIds } }
            });
        }

        if (createdRiderProfileIds.length > 0) {
            await redis.del(
                ...createdRiderProfileIds.map((id) => RIDER_REDIS_KEYS.heartbeat(id))
            );
            await redis.zrem(RIDER_REDIS_KEYS.LOCATIONS, ...createdRiderProfileIds);
        }

        if (restaurantId) {
            await prisma.restaurant.deleteMany({ where: { id: restaurantId } });
        }

        if (createdUserIds.length > 0) {
            await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
        }

        await Promise.allSettled([
            closeDispatchQueue(),
            closeExpiryQueue(),
            prisma.$disconnect(),
            redis.quit()
        ]);
    });

    it("runs full sequential lifecycle: ready -> outbox -> A rejects -> B expires -> C accepts", async () => {
        const createdNotifs: Array<{ riderUserId: string; offerId: string }> = [];
        const expiredNotifs: Array<{ riderUserId: string; offerId: string }> = [];

        setRiderNotificationService({
            async notifyOfferCreated(riderUserId, offer) {
                createdNotifs.push({ riderUserId, offerId: offer.id });
            },
            async notifyOfferExpired(riderUserId, offerId) {
                expiredNotifs.push({ riderUserId, offerId });
            }
        });

        const orderId = await seedOrder(OrderStatus.PREPARING);

        // 1. Restaurant marks order READY_FOR_PICKUP -> outbox event emitted atomically.
        await transitionOrderStatus({
            orderId,
            targetStatus: OrderStatus.READY_FOR_PICKUP,
            actor: { id: ownerId, role: Role.RESTAURANT }
        });

        const readyOutbox = await prisma.outboxEvent.findFirst({
            where: {
                aggregateId: orderId,
                eventType: DISPATCH_EVENTS.ORDER_READY_FOR_PICKUP
            }
        });
        expect(readyOutbox).not.toBeNull();
        expect(readyOutbox?.status).toBe(OutboxStatus.PENDING);

        // 2. Dispatch selects nearest eligible Rider A.
        const dispatch1 = await dispatchOrder(orderId);
        expect(dispatch1.dispatched).toBe(true);
        if (!dispatch1.dispatched) return;
        expect(dispatch1.offer.riderId).toBe(riderA.userId);

        // 3. Rider A rejects via HTTP -> REJECTED, order unassigned, REDISPATCH_ORDER queued.
        const rejectRes = await request(app)
            .post(`/api/v1/dispatch/offers/${dispatch1.offer.id}/reject`)
            .set("Authorization", `Bearer ${riderA.token}`);
        expect(rejectRes.status).toBe(200);
        expect(rejectRes.body.data.offer.status).toBe(DeliveryOfferStatus.REJECTED);

        // 4. Redispatch skips Rider A and picks Rider B.
        const dispatch2 = await dispatchOrder(orderId);
        expect(dispatch2.dispatched).toBe(true);
        if (!dispatch2.dispatched) return;
        expect(dispatch2.offer.riderId).toBe(riderB.userId);

        // 5. Simulate Rider B timeout -> expireDeliveryOffer marks EXPIRED & notifies.
        await prisma.deliveryOffer.update({
            where: { id: dispatch2.offer.id },
            data: { expiresAt: new Date(Date.now() - 2_000) }
        });
        const expireResult = await expireDeliveryOffer(dispatch2.offer.id);
        expect(expireResult).toEqual({ expired: true, orderId });
        expect(expiredNotifs).toEqual([
            { riderUserId: riderB.userId, offerId: dispatch2.offer.id }
        ]);

        // 6. Redispatch skips A and B, picks Rider C.
        const dispatch3 = await dispatchOrder(orderId);
        expect(dispatch3.dispatched).toBe(true);
        if (!dispatch3.dispatched) return;
        expect(dispatch3.offer.riderId).toBe(riderC.userId);

        // 7. Rider C accepts via HTTP -> order assigned, status remains READY_FOR_PICKUP.
        const acceptRes = await request(app)
            .post(`/api/v1/dispatch/offers/${dispatch3.offer.id}/accept`)
            .set("Authorization", `Bearer ${riderC.token}`);
        expect(acceptRes.status).toBe(200);
        expect(acceptRes.body.data.offer.status).toBe(DeliveryOfferStatus.ACCEPTED);
        expect(acceptRes.body.data.order).toEqual({
            id: orderId,
            status: OrderStatus.READY_FOR_PICKUP,
            riderId: riderC.userId
        });

        expect(createdNotifs).toHaveLength(3);

        // Verify complete offer history is preserved.
        const offers = await prisma.deliveryOffer.findMany({
            where: { orderId },
            orderBy: { createdAt: "asc" },
            select: { riderId: true, status: true }
        });
        expect(offers).toEqual([
            { riderId: riderA.userId, status: DeliveryOfferStatus.REJECTED },
            { riderId: riderB.userId, status: DeliveryOfferStatus.EXPIRED },
            { riderId: riderC.userId, status: DeliveryOfferStatus.ACCEPTED }
        ]);

        // Cleanup Rider C capacity for subsequent tests.
        await prisma.order.update({
            where: { id: orderId },
            data: { status: OrderStatus.DELIVERED }
        });
    });

    it("enforces at most one ACCEPTED delivery offer per order at DB level", async () => {
        const orderId = await seedOrder(OrderStatus.READY_FOR_PICKUP);
        const expiresAt = new Date(Date.now() + 30_000);

        await prisma.deliveryOffer.create({
            data: {
                orderId,
                riderId: riderA.userId,
                status: DeliveryOfferStatus.ACCEPTED,
                respondedAt: new Date(),
                expiresAt
            }
        });

        let duplicateErr: unknown;
        try {
            await prisma.deliveryOffer.create({
                data: {
                    orderId,
                    riderId: riderB.userId,
                    status: DeliveryOfferStatus.ACCEPTED,
                    respondedAt: new Date(),
                    expiresAt
                }
            });
        } catch (err) {
            duplicateErr = err;
        }

        expect(duplicateErr).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
        expect((duplicateErr as Prisma.PrismaClientKnownRequestError).code).toBe("P2002");
    });

    it("creates only one PENDING offer under concurrent dispatchOrder calls", async () => {
        const orderId = await seedOrder(OrderStatus.READY_FOR_PICKUP);

        const outcomes = await Promise.all([
            dispatchOrder(orderId),
            dispatchOrder(orderId)
        ]);

        const dispatched = outcomes.filter((o) => o.dispatched);
        const skipped = outcomes.filter((o) => !o.dispatched);
        expect(dispatched).toHaveLength(1);
        expect(skipped).toHaveLength(1);
        expect(skipped[0]).toEqual({
            dispatched: false,
            reason: "PENDING_OFFER_EXISTS"
        });
    });

    it("resolves concurrent accept vs expire with exactly one winner", async () => {
        const orderId = await seedOrder(OrderStatus.READY_FOR_PICKUP);
        const offer = await createDeliveryOffer({
            orderId,
            riderId: riderA.userId
        });

        await prisma.deliveryOffer.update({
            where: { id: offer.id },
            data: { expiresAt: new Date(Date.now() - 100) }
        });

        const [acceptOutcome, expireOutcome] = await Promise.allSettled([
            acceptDeliveryOffer({
                offerId: offer.id,
                actor: { id: riderA.userId, role: Role.RIDER }
            }),
            expireDeliveryOffer(offer.id)
        ]);

        const finalOffer = await prisma.deliveryOffer.findUnique({
            where: { id: offer.id },
            select: { status: true }
        });
        expect(finalOffer?.status).toBe(DeliveryOfferStatus.EXPIRED);
        expect(acceptOutcome.status).toBe("rejected");
        expect(expireOutcome.status).toBe("fulfilled");
    });

    it("publishes pending outbox events once across concurrent pollers and reconciles overdue offers", async () => {
        const orderId = await seedOrder(OrderStatus.READY_FOR_PICKUP);
        const overdue = await prisma.deliveryOffer.create({
            data: {
                orderId,
                riderId: riderA.userId,
                status: DeliveryOfferStatus.PENDING,
                expiresAt: new Date(Date.now() - 5_000)
            }
        });

        // Reconciliation sweep expires overdue offer and inserts REDISPATCH_ORDER outbox event.
        const sweep = await runReconciliationSweep();
        expect(sweep.expiredOffersProcessed).toBeGreaterThanOrEqual(1);

        const expiredRow = await prisma.deliveryOffer.findUnique({
            where: { id: overdue.id },
            select: { status: true }
        });
        expect(expiredRow?.status).toBe(DeliveryOfferStatus.EXPIRED);

        // Concurrent outbox pollers with FOR UPDATE SKIP LOCKED should never double-publish.
        const [batch1, batch2] = await Promise.all([
            processOutboxBatch(50),
            processOutboxBatch(50)
        ]);
        expect(batch1.published + batch2.published).toBeGreaterThanOrEqual(1);

        const publishedEvent = await prisma.outboxEvent.findFirst({
            where: {
                aggregateId: orderId,
                eventType: DISPATCH_EVENTS.REDISPATCH_ORDER
            }
        });
        expect(publishedEvent?.status).toBe(OutboxStatus.PUBLISHED);
        expect(publishedEvent?.attempts).toBe(1);
    });
});
