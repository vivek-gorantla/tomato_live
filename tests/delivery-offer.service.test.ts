import { randomUUID } from "node:crypto";
import { prisma } from "../src/config/database.js";
import { redis } from "../src/config/redis.js";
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
    DISPATCH_ERROR_CODES
} from "../src/modules/dispatch/dispatch.constants.js";
import { createDeliveryOffer } from "../src/modules/dispatch/delivery-offer.service.js";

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
});
