import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../src/app.js";
import { prisma } from "../src/config/database.js";
import { redis } from "../src/config/redis.js";
import { signAccessToken } from "../src/lib/jwt.js";
import {
    DeliveryOfferStatus,
    OrderStatus,
    RiderStatus,
    Role,
    UserStatus
} from "../src/generated/prisma/enums.js";
import { ORDER_ERROR_CODES } from "../src/modules/orders/order.constants.js";
import {
    RIDER_ERROR_CODES,
    RIDER_HEARTBEAT_TTL_SECONDS,
    RIDER_REDIS_KEYS
} from "../src/modules/riders/rider.constants.js";
import {
    DISPATCH_CONFIG,
    DISPATCH_ERROR_CODES,
    DISPATCH_EVENTS
} from "../src/modules/dispatch/dispatch.constants.js";
import {
    acceptDeliveryOffer,
    createDeliveryOffer,
    expireDeliveryOffer,
    rejectDeliveryOffer
} from "../src/modules/dispatch/delivery-offer.service.js";

describe("createDeliveryOffer Integration", () => {
    const runId = randomUUID().slice(0, 8);
    const createdUserIds: string[] = [];
    const createdRiderProfileIds: string[] = [];
    const createdOrderIds: string[] = [];
    let restaurantId = "";
    let customerId = "";

    let eligibleRider = { userId: "", profileId: "" };
    let secondRider = { userId: "", profileId: "" };
    let offlineRider = { userId: "", profileId: "" };
    let staleRider = { userId: "", profileId: "" };
    let fullRider = { userId: "", profileId: "" };

    async function createOrder(
        status: OrderStatus,
        riderId: string | null = null
    ): Promise<string> {
        const order = await prisma.order.create({
            data: {
                customerId,
                restaurantId,
                riderId,
                totalAmountPaise: 15000,
                status,
                deliveryAddress: "123 Dispatch St"
            }
        });
        createdOrderIds.push(order.id);
        return order.id;
    }

    beforeAll(async () => {
        await prisma.$connect();
        await redis.connect();

        const [owner, customer, ...riders] = await Promise.all([
            prisma.user.create({
                data: {
                    name: "Offer Owner",
                    email: `offer-owner-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RESTAURANT,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Offer Customer",
                    email: `offer-cust-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.CUSTOMER,
                    status: UserStatus.ACTIVE
                }
            }),
            ...["eligible", "second", "offline", "stale", "full"].map((label) =>
                prisma.user.create({
                    data: {
                        name: `Offer Rider ${label}`,
                        email: `offer-${label}-${runId}@example.com`,
                        passwordHash: "hashed",
                        role: Role.RIDER,
                        status: UserStatus.ACTIVE
                    }
                })
            )
        ]);

        customerId = customer.id;
        createdUserIds.push(owner.id, customer.id, ...riders.map((u) => u.id));

        const restaurant = await prisma.restaurant.create({
            data: {
                ownerId: owner.id,
                name: `Offer Kitchen ${runId}`,
                address: "1 Offer Road"
            }
        });
        restaurantId = restaurant.id;

        const statuses: RiderStatus[] = [
            RiderStatus.AVAILABLE,
            RiderStatus.AVAILABLE,
            RiderStatus.OFFLINE,
            RiderStatus.AVAILABLE,
            RiderStatus.ON_DELIVERY
        ];

        const profiles = await Promise.all(
            riders.map((riderUser, idx) =>
                prisma.riderProfile.create({
                    data: {
                        userId: riderUser.id,
                        licenceNumber: `LIC-OFF-${idx}-${runId}`,
                        vehicleModel: "Activa",
                        vehicleRegistration: `KA08O${idx}${runId.slice(0, 3).toUpperCase()}`,
                        status: statuses[idx]
                    }
                })
            )
        );
        createdRiderProfileIds.push(...profiles.map((p) => p.id));

        [eligibleRider, secondRider, offlineRider, staleRider, fullRider] = riders.map(
            (u, idx) => ({ userId: u.id, profileId: profiles[idx].id })
        );

        const now = Date.now().toString();
        await Promise.all(
            [eligibleRider.profileId, secondRider.profileId, fullRider.profileId].map((id) =>
                redis.set(RIDER_REDIS_KEYS.heartbeat(id), now, "EX", RIDER_HEARTBEAT_TTL_SECONDS)
            )
        );

        // Give fullRider maximum concurrent active orders.
        for (let i = 0; i < DISPATCH_CONFIG.RIDER_MAX_ACTIVE_ORDERS; i += 1) {
            await createOrder(OrderStatus.PREPARING, fullRider.userId);
        }
    });

    afterAll(async () => {
        if (createdOrderIds.length > 0) {
            const offerRows = await prisma.deliveryOffer.findMany({
                where: { orderId: { in: createdOrderIds } },
                select: { id: true }
            });
            const aggregateIds = [...createdOrderIds, ...offerRows.map((o) => o.id)];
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
        }

        if (restaurantId) {
            await prisma.restaurant.deleteMany({ where: { id: restaurantId } });
        }

        if (createdUserIds.length > 0) {
            await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
        }

        await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    });

    it("creates a PENDING offer with expected expiry for an eligible rider", async () => {
        const orderId = await createOrder(OrderStatus.READY_FOR_PICKUP);
        const before = Date.now();

        const offer = await createDeliveryOffer({
            orderId,
            riderId: eligibleRider.userId
        });

        const after = Date.now();
        expect(offer.orderId).toBe(orderId);
        expect(offer.riderId).toBe(eligibleRider.userId);
        expect(offer.status).toBe(DeliveryOfferStatus.PENDING);

        const expectedMin = before + DISPATCH_CONFIG.OFFER_EXPIRY_SECONDS * 1000;
        const expectedMax = after + DISPATCH_CONFIG.OFFER_EXPIRY_SECONDS * 1000;
        expect(offer.expiresAt.getTime()).toBeGreaterThanOrEqual(expectedMin);
        expect(offer.expiresAt.getTime()).toBeLessThanOrEqual(expectedMax);
    });

    it("rejects duplicate active PENDING offer for the same order", async () => {
        const orderId = await createOrder(OrderStatus.READY_FOR_PICKUP);

        await createDeliveryOffer({ orderId, riderId: eligibleRider.userId });

        await expect(
            createDeliveryOffer({ orderId, riderId: secondRider.userId })
        ).rejects.toMatchObject({
            statusCode: 409,
            code: DISPATCH_ERROR_CODES.DUPLICATE_ACTIVE_OFFER
        });
    });

    it("prevents two concurrent offers for the same order", async () => {
        const orderId = await createOrder(OrderStatus.READY_FOR_PICKUP);

        const outcomes = await Promise.allSettled([
            createDeliveryOffer({ orderId, riderId: eligibleRider.userId }),
            createDeliveryOffer({ orderId, riderId: secondRider.userId })
        ]);

        const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
        const rejected = outcomes.filter(
            (o): o is PromiseRejectedResult => o.status === "rejected"
        );

        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(1);
        expect(rejected[0].reason).toMatchObject({
            statusCode: 409,
            code: DISPATCH_ERROR_CODES.DUPLICATE_ACTIVE_OFFER
        });
    });

    it("expires overdue PENDING offer and allows creating a new offer", async () => {
        const orderId = await createOrder(OrderStatus.READY_FOR_PICKUP);
        const expiredOffer = await prisma.deliveryOffer.create({
            data: {
                orderId,
                riderId: eligibleRider.userId,
                status: DeliveryOfferStatus.PENDING,
                expiresAt: new Date(Date.now() - 5_000)
            }
        });

        const newOffer = await createDeliveryOffer({
            orderId,
            riderId: secondRider.userId
        });

        const oldRow = await prisma.deliveryOffer.findUnique({
            where: { id: expiredOffer.id },
            select: { status: true }
        });

        expect(oldRow?.status).toBe(DeliveryOfferStatus.EXPIRED);
        expect(newOffer.status).toBe(DeliveryOfferStatus.PENDING);
        expect(newOffer.riderId).toBe(secondRider.userId);
    });

    it("rejects ineligible riders (missing profile, offline, stale heartbeat, full capacity)", async () => {
        const orderId = await createOrder(OrderStatus.READY_FOR_PICKUP);

        await expect(
            createDeliveryOffer({ orderId, riderId: randomUUID() })
        ).rejects.toMatchObject({
            statusCode: 404,
            code: RIDER_ERROR_CODES.RIDER_PROFILE_NOT_FOUND
        });

        await expect(
            createDeliveryOffer({ orderId, riderId: offlineRider.userId })
        ).rejects.toMatchObject({
            statusCode: 409,
            code: RIDER_ERROR_CODES.RIDER_NOT_ONLINE
        });

        await expect(
            createDeliveryOffer({ orderId, riderId: staleRider.userId })
        ).rejects.toMatchObject({
            statusCode: 409,
            code: RIDER_ERROR_CODES.RIDER_NOT_ONLINE
        });

        await expect(
            createDeliveryOffer({ orderId, riderId: fullRider.userId })
        ).rejects.toMatchObject({
            statusCode: 409,
            code: DISPATCH_ERROR_CODES.RIDER_CAPACITY_EXCEEDED
        });
    });

    it("rejects missing, already-assigned, and non-dispatchable orders", async () => {
        await expect(
            createDeliveryOffer({ orderId: randomUUID(), riderId: eligibleRider.userId })
        ).rejects.toMatchObject({
            statusCode: 404,
            code: ORDER_ERROR_CODES.ORDER_NOT_FOUND
        });

        const assignedOrderId = await createOrder(
            OrderStatus.READY_FOR_PICKUP,
            secondRider.userId
        );
        await expect(
            createDeliveryOffer({ orderId: assignedOrderId, riderId: eligibleRider.userId })
        ).rejects.toMatchObject({
            statusCode: 409,
            code: DISPATCH_ERROR_CODES.ORDER_ALREADY_ASSIGNED
        });
        await prisma.order.update({
            where: { id: assignedOrderId },
            data: { status: OrderStatus.DELIVERED }
        });

        for (const status of [
            OrderStatus.PLACED,
            OrderStatus.CONFIRMED,
            OrderStatus.PREPARING
        ]) {
            const nonDispatchableOrderId = await createOrder(status);
            await expect(
                createDeliveryOffer({
                    orderId: nonDispatchableOrderId,
                    riderId: eligibleRider.userId
                })
            ).rejects.toMatchObject({
                statusCode: 409,
                code: DISPATCH_ERROR_CODES.ORDER_NOT_ELIGIBLE_FOR_DISPATCH
            });
        }
    });

    describe("acceptDeliveryOffer", () => {
        it("accepts a PENDING offer, assigns rider, keeps READY_FOR_PICKUP, and logs history", async () => {
            const orderId = await createOrder(OrderStatus.READY_FOR_PICKUP);
            const created = await createDeliveryOffer({
                orderId,
                riderId: eligibleRider.userId
            });

            const accepted = await acceptDeliveryOffer({
                offerId: created.id,
                actor: { id: eligibleRider.userId, role: Role.RIDER }
            });

            expect(accepted.offer.status).toBe(DeliveryOfferStatus.ACCEPTED);
            expect(accepted.offer.respondedAt).toBeInstanceOf(Date);
            expect(accepted.order).toEqual({
                id: orderId,
                status: OrderStatus.READY_FOR_PICKUP,
                riderId: eligibleRider.userId
            });

            const [dbOrder, dbOffer, history] = await Promise.all([
                prisma.order.findUnique({
                    where: { id: orderId },
                    select: { riderId: true, status: true }
                }),
                prisma.deliveryOffer.findUnique({
                    where: { id: created.id },
                    select: { status: true, respondedAt: true }
                }),
                prisma.orderStatusHistory.findMany({
                    where: { orderId },
                    select: { previousStatus: true, newStatus: true, changedBy: true }
                })
            ]);

            expect(dbOrder).toEqual({
                riderId: eligibleRider.userId,
                status: OrderStatus.READY_FOR_PICKUP
            });
            expect(dbOffer?.status).toBe(DeliveryOfferStatus.ACCEPTED);
            expect(dbOffer?.respondedAt).not.toBeNull();
            expect(history).toEqual([
                {
                    previousStatus: OrderStatus.READY_FOR_PICKUP,
                    newStatus: OrderStatus.READY_FOR_PICKUP,
                    changedBy: eligibleRider.userId
                }
            ]);

            // Cleanup so eligibleRider keeps full capacity for subsequent tests.
            await prisma.order.update({
                where: { id: orderId },
                data: { status: OrderStatus.DELIVERED }
            });
        });

        it("rejects non-RIDER actors, missing offers, and offers belonging to another rider", async () => {
            const orderId = await createOrder(OrderStatus.READY_FOR_PICKUP);
            const created = await createDeliveryOffer({
                orderId,
                riderId: eligibleRider.userId
            });

            await expect(
                acceptDeliveryOffer({
                    offerId: created.id,
                    actor: { id: customerId, role: Role.CUSTOMER }
                })
            ).rejects.toMatchObject({
                statusCode: 403,
                code: RIDER_ERROR_CODES.UNAUTHORIZED_RIDER
            });

            await expect(
                acceptDeliveryOffer({
                    offerId: randomUUID(),
                    actor: { id: eligibleRider.userId, role: Role.RIDER }
                })
            ).rejects.toMatchObject({
                statusCode: 404,
                code: DISPATCH_ERROR_CODES.OFFER_NOT_FOUND
            });

            await expect(
                acceptDeliveryOffer({
                    offerId: created.id,
                    actor: { id: secondRider.userId, role: Role.RIDER }
                })
            ).rejects.toMatchObject({
                statusCode: 403,
                code: RIDER_ERROR_CODES.UNAUTHORIZED_RIDER
            });
        });

        it("persists EXPIRED status when accepting an overdue offer", async () => {
            const orderId = await createOrder(OrderStatus.READY_FOR_PICKUP);
            const expired = await prisma.deliveryOffer.create({
                data: {
                    orderId,
                    riderId: eligibleRider.userId,
                    status: DeliveryOfferStatus.PENDING,
                    expiresAt: new Date(Date.now() - 5_000)
                }
            });

            await expect(
                acceptDeliveryOffer({
                    offerId: expired.id,
                    actor: { id: eligibleRider.userId, role: Role.RIDER }
                })
            ).rejects.toMatchObject({
                statusCode: 409,
                code: DISPATCH_ERROR_CODES.OFFER_EXPIRED
            });

            const dbOffer = await prisma.deliveryOffer.findUnique({
                where: { id: expired.id },
                select: { status: true }
            });
            expect(dbOffer?.status).toBe(DeliveryOfferStatus.EXPIRED);
        });

        it("allows only one winner under concurrent acceptDeliveryOffer calls", async () => {
            const orderId = await createOrder(OrderStatus.READY_FOR_PICKUP);
            const created = await createDeliveryOffer({
                orderId,
                riderId: eligibleRider.userId
            });

            const outcomes = await Promise.allSettled([
                acceptDeliveryOffer({
                    offerId: created.id,
                    actor: { id: eligibleRider.userId, role: Role.RIDER }
                }),
                acceptDeliveryOffer({
                    offerId: created.id,
                    actor: { id: eligibleRider.userId, role: Role.RIDER }
                })
            ]);

            const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
            const rejected = outcomes.filter(
                (o): o is PromiseRejectedResult => o.status === "rejected"
            );

            expect(fulfilled).toHaveLength(1);
            expect(rejected).toHaveLength(1);
            expect(rejected[0].reason).toMatchObject({
                statusCode: 409,
                code: DISPATCH_ERROR_CODES.OFFER_ALREADY_RESPONDED
            });

            await prisma.order.update({
                where: { id: orderId },
                data: { status: OrderStatus.DELIVERED }
            });
        });

        it("enforces rider capacity under concurrent acceptances of two offers", async () => {
            // Pre-assign 1 active order to secondRider so only 1 capacity slot remains.
            const existingOrderId = await createOrder(
                OrderStatus.PREPARING,
                secondRider.userId
            );
            const orderAId = await createOrder(OrderStatus.READY_FOR_PICKUP);
            const orderBId = await createOrder(OrderStatus.READY_FOR_PICKUP);

            const [offerA, offerB] = await Promise.all([
                createDeliveryOffer({ orderId: orderAId, riderId: secondRider.userId }),
                createDeliveryOffer({ orderId: orderBId, riderId: secondRider.userId })
            ]);

            const outcomes = await Promise.allSettled([
                acceptDeliveryOffer({
                    offerId: offerA.id,
                    actor: { id: secondRider.userId, role: Role.RIDER }
                }),
                acceptDeliveryOffer({
                    offerId: offerB.id,
                    actor: { id: secondRider.userId, role: Role.RIDER }
                })
            ]);

            const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
            const rejected = outcomes.filter(
                (o): o is PromiseRejectedResult => o.status === "rejected"
            );

            expect(fulfilled).toHaveLength(1);
            expect(rejected).toHaveLength(1);
            expect(rejected[0].reason).toMatchObject({
                statusCode: 409,
                code: DISPATCH_ERROR_CODES.RIDER_CAPACITY_EXCEEDED
            });

            const activeCount = await prisma.order.count({
                where: {
                    riderId: secondRider.userId,
                    id: { in: [existingOrderId, orderAId, orderBId] },
                    status: { notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED, OrderStatus.REJECTED] }
                }
            });
            expect(activeCount).toBe(DISPATCH_CONFIG.RIDER_MAX_ACTIVE_ORDERS);
        });
    });

    describe("rejectDeliveryOffer, expireDeliveryOffer & HTTP routes", () => {
        it("rejects a PENDING offer via HTTP, leaves order unassigned, and creates REDISPATCH_ORDER outbox event", async () => {
            const orderId = await createOrder(OrderStatus.READY_FOR_PICKUP);
            const created = await createDeliveryOffer({
                orderId,
                riderId: eligibleRider.userId
            });

            const riderToken = signAccessToken({
                sub: eligibleRider.userId,
                role: Role.RIDER,
                sid: randomUUID()
            }).token;

            const res = await request(app)
                .post(`/api/v1/dispatch/offers/${created.id}/reject`)
                .set("Authorization", `Bearer ${riderToken}`);

            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            expect(res.body.data.offer.status).toBe(DeliveryOfferStatus.REJECTED);

            const [order, outbox] = await Promise.all([
                prisma.order.findUnique({
                    where: { id: orderId },
                    select: { status: true, riderId: true }
                }),
                prisma.outboxEvent.findFirst({
                    where: {
                        aggregateId: orderId,
                        eventType: DISPATCH_EVENTS.REDISPATCH_ORDER
                    }
                })
            ]);

            expect(order).toEqual({
                status: OrderStatus.READY_FOR_PICKUP,
                riderId: null
            });
            expect(outbox).not.toBeNull();
        });

        it("accepts a PENDING offer via HTTP and rejects non-RIDER / invalid UUID", async () => {
            const customerToken = signAccessToken({
                sub: customerId,
                role: Role.CUSTOMER,
                sid: randomUUID()
            }).token;
            const riderToken = signAccessToken({
                sub: eligibleRider.userId,
                role: Role.RIDER,
                sid: randomUUID()
            }).token;

            const unauthRes = await request(app).post(
                `/api/v1/dispatch/offers/${randomUUID()}/accept`
            );
            expect(unauthRes.status).toBe(401);

            const forbiddenRes = await request(app)
                .post(`/api/v1/dispatch/offers/${randomUUID()}/accept`)
                .set("Authorization", `Bearer ${customerToken}`);
            expect(forbiddenRes.status).toBe(403);

            const invalidIdRes = await request(app)
                .post("/api/v1/dispatch/offers/not-a-uuid/accept")
                .set("Authorization", `Bearer ${riderToken}`);
            expect(invalidIdRes.status).toBe(400);

            const orderId = await createOrder(OrderStatus.READY_FOR_PICKUP);
            const created = await createDeliveryOffer({
                orderId,
                riderId: eligibleRider.userId
            });

            const acceptRes = await request(app)
                .post(`/api/v1/dispatch/offers/${created.id}/accept`)
                .set("Authorization", `Bearer ${riderToken}`);

            expect(acceptRes.status).toBe(200);
            expect(acceptRes.body.data.offer.status).toBe(DeliveryOfferStatus.ACCEPTED);
            expect(acceptRes.body.data.order.status).toBe(OrderStatus.READY_FOR_PICKUP);

            await prisma.order.update({
                where: { id: orderId },
                data: { status: OrderStatus.DELIVERED }
            });
        });

        it("resolves concurrent accept vs reject with exactly one winner", async () => {
            const orderId = await createOrder(OrderStatus.READY_FOR_PICKUP);
            const created = await createDeliveryOffer({
                orderId,
                riderId: eligibleRider.userId
            });

            const outcomes = await Promise.allSettled([
                acceptDeliveryOffer({
                    offerId: created.id,
                    actor: { id: eligibleRider.userId, role: Role.RIDER }
                }),
                rejectDeliveryOffer({
                    offerId: created.id,
                    actor: { id: eligibleRider.userId, role: Role.RIDER }
                })
            ]);

            expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
            expect(outcomes.filter((o) => o.status === "rejected")).toHaveLength(1);

            await prisma.order.update({
                where: { id: orderId },
                data: { status: OrderStatus.DELIVERED }
            });
        });

        it("expires overdue PENDING offer via expireDeliveryOffer and queues redispatch", async () => {
            const orderId = await createOrder(OrderStatus.READY_FOR_PICKUP);
            const expired = await prisma.deliveryOffer.create({
                data: {
                    orderId,
                    riderId: eligibleRider.userId,
                    status: DeliveryOfferStatus.PENDING,
                    expiresAt: new Date(Date.now() - 5_000)
                }
            });

            const first = await expireDeliveryOffer(expired.id);
            const second = await expireDeliveryOffer(expired.id);

            expect(first).toEqual({ expired: true, orderId });
            expect(second).toEqual({ expired: false });

            const outboxEvents = await prisma.outboxEvent.findMany({
                where: {
                    aggregateId: orderId,
                    eventType: DISPATCH_EVENTS.REDISPATCH_ORDER
                }
            });
            expect(outboxEvents).toHaveLength(1);
        });
    });
});
