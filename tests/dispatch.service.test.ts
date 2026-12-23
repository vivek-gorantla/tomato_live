import { randomUUID } from "node:crypto";
import { prisma } from "../src/config/database.js";
import { redis } from "../src/config/redis.js";
import { Prisma } from "../src/generated/prisma/client.js";
import {
    DeliveryOfferStatus,
    OrderStatus,
    RiderStatus,
    Role,
    UserStatus
} from "../src/generated/prisma/enums.js";
import {
    RIDER_HEARTBEAT_TTL_SECONDS,
    RIDER_REDIS_KEYS
} from "../src/modules/riders/rider.constants.js";
import {
    filterActiveRiders,
    filterAvailableRiders,
    filterRidersByCapacity,
    findNearByRiders
} from "../src/modules/dispatch/dispatch.service.js";

describe("Dispatch Service Integration", () => {
    const runId = randomUUID().slice(0, 8);
    // Unique far-from-zero test anchor so unrelated riders in Redis don't collide.
    const origin = { latitude: -40.1234, longitude: 120.5678 };

    const createdUserIds: string[] = [];
    const createdRiderProfileIds: string[] = [];
    const createdOrderIds: string[] = [];
    let restaurantId = "";
    let customerId = "";

    let freeRider = { userId: "", profileId: "" };
    let partialRider = { userId: "", profileId: "" };
    let fullRider = { userId: "", profileId: "" };
    let staleRider = { userId: "", profileId: "" };
    let offlineRider = { userId: "", profileId: "" };
    let farRider = { userId: "", profileId: "" };

    beforeAll(async () => {
        await prisma.$connect();
        await redis.connect();

        const [owner, customer, ...riders] = await Promise.all([
            prisma.user.create({
                data: {
                    name: "Dispatch Owner",
                    email: `disp-owner-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RESTAURANT,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Dispatch Customer",
                    email: `disp-cust-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.CUSTOMER,
                    status: UserStatus.ACTIVE
                }
            }),
            ...["free", "partial", "full", "stale", "offline", "far"].map((label) =>
                prisma.user.create({
                    data: {
                        name: `Rider ${label}`,
                        email: `disp-${label}-${runId}@example.com`,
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
                name: `Dispatch Kitchen ${runId}`,
                address: "1 Test Road"
            }
        });
        restaurantId = restaurant.id;

        const statuses: RiderStatus[] = [
            RiderStatus.AVAILABLE,
            RiderStatus.ON_DELIVERY,
            RiderStatus.ON_DELIVERY,
            RiderStatus.AVAILABLE,
            RiderStatus.OFFLINE,
            RiderStatus.AVAILABLE
        ];

        const profiles = await Promise.all(
            riders.map((riderUser, idx) =>
                prisma.riderProfile.create({
                    data: {
                        userId: riderUser.id,
                        licenceNumber: `LIC-DISP-${idx}-${runId}`,
                        vehicleModel: "Activa",
                        vehicleRegistration: `KA09D${idx}${runId.slice(0, 3).toUpperCase()}`,
                        status: statuses[idx]
                    }
                })
            )
        );
        createdRiderProfileIds.push(...profiles.map((p) => p.id));

        [freeRider, partialRider, fullRider, staleRider, offlineRider, farRider] =
            riders.map((u, idx) => ({ userId: u.id, profileId: profiles[idx].id }));

        // Seed Redis GEO positions (within 5km except farRider).
        await redis.geoadd(
            RIDER_REDIS_KEYS.LOCATIONS,
            origin.longitude + 0.005,
            origin.latitude,
            freeRider.profileId,
            origin.longitude + 0.01,
            origin.latitude,
            partialRider.profileId,
            origin.longitude + 0.015,
            origin.latitude,
            fullRider.profileId,
            origin.longitude + 0.02,
            origin.latitude,
            staleRider.profileId,
            origin.longitude + 0.025,
            origin.latitude,
            offlineRider.profileId,
            origin.longitude + 0.2,
            origin.latitude,
            farRider.profileId
        );

        // Heartbeats active for everyone except staleRider.
        const now = Date.now().toString();
        await Promise.all(
            [
                freeRider.profileId,
                partialRider.profileId,
                fullRider.profileId,
                offlineRider.profileId,
                farRider.profileId
            ].map((id) =>
                redis.set(RIDER_REDIS_KEYS.heartbeat(id), now, "EX", RIDER_HEARTBEAT_TTL_SECONDS)
            )
        );

        // Seed active orders: partialRider has 1 PREPARING, fullRider has 2 (CONFIRMED + OUT_FOR_DELIVERY).
        const orders = await Promise.all([
            prisma.order.create({
                data: {
                    customerId,
                    restaurantId,
                    riderId: partialRider.userId,
                    totalAmountPaise: 10000,
                    status: OrderStatus.PREPARING,
                    deliveryAddress: "123 Test St"
                }
            }),
            prisma.order.create({
                data: {
                    customerId,
                    restaurantId,
                    riderId: fullRider.userId,
                    totalAmountPaise: 10000,
                    status: OrderStatus.CONFIRMED,
                    deliveryAddress: "123 Test St"
                }
            }),
            prisma.order.create({
                data: {
                    customerId,
                    restaurantId,
                    riderId: fullRider.userId,
                    totalAmountPaise: 10000,
                    status: OrderStatus.OUT_FOR_DELIVERY,
                    deliveryAddress: "123 Test St"
                }
            }),
            // Terminal order for freeRider must NOT count toward capacity.
            prisma.order.create({
                data: {
                    customerId,
                    restaurantId,
                    riderId: freeRider.userId,
                    totalAmountPaise: 10000,
                    status: OrderStatus.DELIVERED,
                    deliveryAddress: "123 Test St"
                }
            })
        ]);
        createdOrderIds.push(...orders.map((o) => o.id));
    });

    afterAll(async () => {
        if (createdRiderProfileIds.length > 0) {
            await redis.del(
                ...createdRiderProfileIds.map((id) => RIDER_REDIS_KEYS.heartbeat(id))
            );
            await redis.zrem(RIDER_REDIS_KEYS.LOCATIONS, ...createdRiderProfileIds);
        }

        if (createdOrderIds.length > 0) {
            await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
        }

        if (restaurantId) {
            await prisma.restaurant.deleteMany({ where: { id: restaurantId } });
        }

        if (createdUserIds.length > 0) {
            await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
        }

        await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    });

    it("discovers, filters by heartbeat, availability, and capacity in distance order", async () => {
        const nearby = await findNearByRiders(origin);
        expect(nearby.map((r) => r.riderId)).toEqual([
            freeRider.profileId,
            partialRider.profileId,
            fullRider.profileId,
            staleRider.profileId,
            offlineRider.profileId
        ]);

        const active = await filterActiveRiders(nearby);
        expect(active.map((r) => r.riderId)).toEqual([
            freeRider.profileId,
            partialRider.profileId,
            fullRider.profileId,
            offlineRider.profileId
        ]);

        const available = await filterAvailableRiders(active);
        expect(available.map((r) => r.riderId)).toEqual([
            freeRider.profileId,
            partialRider.profileId,
            fullRider.profileId
        ]);

        const eligible = await filterRidersByCapacity(available);
        expect(eligible).toHaveLength(2);
        expect(eligible[0]).toMatchObject({
            riderId: freeRider.profileId,
            userId: freeRider.userId,
            activeOrderCount: 0,
            availableCapacity: 2
        });
        expect(eligible[1]).toMatchObject({
            riderId: partialRider.profileId,
            userId: partialRider.userId,
            activeOrderCount: 1,
            availableCapacity: 1
        });
        expect(eligible[0].distanceKm).toBeLessThan(eligible[1].distanceKm);
    });

    it("enforces at most one PENDING delivery offer per order at the database level", async () => {
        const [orderAId, orderBId] = createdOrderIds;
        const expiresAt = new Date(Date.now() + 30_000);

        try {
            // Historical REJECTED offer + one PENDING offer for the same order are allowed.
            await prisma.deliveryOffer.create({
                data: {
                    orderId: orderAId,
                    riderId: freeRider.userId,
                    status: DeliveryOfferStatus.REJECTED,
                    expiresAt
                }
            });

            await prisma.deliveryOffer.create({
                data: {
                    orderId: orderAId,
                    riderId: partialRider.userId,
                    status: DeliveryOfferStatus.PENDING,
                    expiresAt
                }
            });

            // A PENDING offer for a different order is allowed.
            await prisma.deliveryOffer.create({
                data: {
                    orderId: orderBId,
                    riderId: fullRider.userId,
                    status: DeliveryOfferStatus.PENDING,
                    expiresAt
                }
            });

            // A second PENDING offer for Order A must fail with PostgreSQL unique violation (P2002).
            let duplicateError: unknown;
            try {
                await prisma.deliveryOffer.create({
                    data: {
                        orderId: orderAId,
                        riderId: fullRider.userId,
                        status: DeliveryOfferStatus.PENDING,
                        expiresAt
                    }
                });
            } catch (error) {
                duplicateError = error;
            }

            expect(duplicateError).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
            expect((duplicateError as Prisma.PrismaClientKnownRequestError).code).toBe("P2002");
        } finally {
            await prisma.deliveryOffer.deleteMany({
                where: { orderId: { in: [orderAId, orderBId] } }
            });
        }
    });
});
