import http from "node:http";
import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../src/app.js";
import {
    DeliveryStatus,
    OrderStatus,
    RiderStatus,
    Role,
    UserStatus
} from "../src/generated/prisma/enums.js";
import { prisma } from "../src/config/database.js";
import { redis } from "../src/config/redis.js";
import { signAccessToken } from "../src/lib/jwt.js";
import { RIDER_REDIS_KEYS } from "../src/modules/riders/rider.constants.js";
import { createDeliveryOffer } from "../src/modules/dispatch/delivery-offer.service.js";
import { TRACKING_REDIS_KEYS } from "../src/modules/tracking/tracking.constants.js";
import { sseHub } from "../src/modules/tracking/sse/sse-hub.service.js";

function issueToken(userId: string, role: Role): string {
    return signAccessToken({
        sub: userId,
        role,
        sid: randomUUID()
    }).token;
}

describe("Phase 5 — Delivery Tracking Integration", () => {
    const runId = randomUUID().slice(0, 8);
    const createdUserIds: string[] = [];
    const createdRiderProfileIds: string[] = [];
    const createdOrderIds: string[] = [];

    let ownerId = "";
    let ownerToken = "";
    let customerId = "";
    let customerToken = "";
    let otherCustomerId = "";
    let otherCustomerToken = "";
    let restaurantId = "";
    let riderA = { userId: "", profileId: "", token: "" };
    let riderB = { userId: "", profileId: "", token: "" };

    async function seedReadyOrder(withCoords = true): Promise<string> {
        const order = await prisma.order.create({
            data: {
                customerId,
                restaurantId,
                totalAmountPaise: 32000,
                status: OrderStatus.READY_FOR_PICKUP,
                deliveryAddress: "100 Indiranagar Main Road",
                deliveryLatitude: withCoords ? 12.9716 : null,
                deliveryLongitude: withCoords ? 77.6412 : null
            }
        });
        createdOrderIds.push(order.id);
        return order.id;
    }

    async function setRiderOnlineWithGeo(profileId: string): Promise<void> {
        await prisma.riderProfile.update({
            where: { id: profileId },
            data: { status: RiderStatus.AVAILABLE }
        });
        await redis.geoadd(RIDER_REDIS_KEYS.LOCATIONS, 77.606, 12.975, profileId);
        await redis.set(RIDER_REDIS_KEYS.heartbeat(profileId), Date.now().toString(), "EX", 60);
    }

    beforeAll(async () => {
        await prisma.$connect();
        await redis.connect();

        const [owner, customer, otherCustomer, userA, userB] = await Promise.all([
            prisma.user.create({
                data: {
                    name: "Track Owner",
                    email: `track-owner-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RESTAURANT,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Track Customer",
                    email: `track-cust-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.CUSTOMER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Other Customer",
                    email: `track-other-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.CUSTOMER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Track Rider A",
                    email: `track-ra-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RIDER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Track Rider B",
                    email: `track-rb-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RIDER,
                    status: UserStatus.ACTIVE
                }
            })
        ]);

        ownerId = owner.id;
        ownerToken = issueToken(ownerId, Role.RESTAURANT);
        customerId = customer.id;
        customerToken = issueToken(customerId, Role.CUSTOMER);
        otherCustomerId = otherCustomer.id;
        otherCustomerToken = issueToken(otherCustomerId, Role.CUSTOMER);
        createdUserIds.push(ownerId, customerId, otherCustomerId, userA.id, userB.id);

        const restaurant = await prisma.restaurant.create({
            data: {
                ownerId,
                name: `Track Kitchen ${runId}`,
                address: "MG Road",
                latitude: 12.975,
                longitude: 77.606,
                isActive: true
            }
        });
        restaurantId = restaurant.id;

        const [profileA, profileB] = await Promise.all([
            prisma.riderProfile.create({
                data: {
                    userId: userA.id,
                    licenceNumber: `TRK-A-${runId}`,
                    vehicleModel: "Honda Activa",
                    vehicleRegistration: `KA01TR${runId.slice(0, 4)}`,
                    status: RiderStatus.AVAILABLE
                }
            }),
            prisma.riderProfile.create({
                data: {
                    userId: userB.id,
                    licenceNumber: `TRK-B-${runId}`,
                    vehicleModel: "TVS Jupiter",
                    status: RiderStatus.AVAILABLE
                }
            })
        ]);

        riderA = { userId: userA.id, profileId: profileA.id, token: issueToken(userA.id, Role.RIDER) };
        riderB = { userId: userB.id, profileId: profileB.id, token: issueToken(userB.id, Role.RIDER) };
        createdRiderProfileIds.push(profileA.id, profileB.id);

        await Promise.all([
            setRiderOnlineWithGeo(riderA.profileId),
            setRiderOnlineWithGeo(riderB.profileId)
        ]);
    });

    afterAll(async () => {
        await sseHub.shutdown();

        if (createdOrderIds.length > 0) {
            await prisma.outboxEvent.deleteMany({
                where: { aggregateId: { in: createdOrderIds } }
            });
            await prisma.order.deleteMany({
                where: { id: { in: createdOrderIds } }
            });
            for (const orderId of createdOrderIds) {
                await redis.del(
                    TRACKING_REDIS_KEYS.orderSnapshot(orderId),
                    TRACKING_REDIS_KEYS.orderSeq(orderId),
                    TRACKING_REDIS_KEYS.orderEvents(orderId)
                );
            }
        }
        if (restaurantId) {
            await prisma.restaurant.deleteMany({ where: { id: restaurantId } });
        }
        if (createdRiderProfileIds.length > 0) {
            for (const profileId of createdRiderProfileIds) {
                await redis.zrem(RIDER_REDIS_KEYS.LOCATIONS, profileId);
                await redis.del(
                    RIDER_REDIS_KEYS.heartbeat(profileId),
                    TRACKING_REDIS_KEYS.riderMeta(profileId),
                    TRACKING_REDIS_KEYS.riderPersist(profileId),
                    TRACKING_REDIS_KEYS.riderActiveOrders(profileId)
                );
            }
            await prisma.riderProfile.deleteMany({
                where: { id: { in: createdRiderProfileIds } }
            });
        }
        if (createdUserIds.length > 0) {
            await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
        }

        await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    });

    it("tracks full delivery lifecycle end-to-end with GPS throttling, stale guard, ETA, and SSE ticket auth", async () => {
        const orderId = await seedReadyOrder(true);
        const offer = await createDeliveryOffer({ orderId, riderId: riderA.userId });

        // 1. Rider accepts offer -> Delivery ASSIGNED, Rider ON_DELIVERY
        const acceptRes = await request(app)
            .post(`/api/v1/dispatch/offers/${offer.id}/accept`)
            .set("Authorization", `Bearer ${riderA.token}`)
            .expect(200);
        expect(acceptRes.body.data.order.status).toBe(OrderStatus.READY_FOR_PICKUP);

        const riderAfterAccept = await prisma.riderProfile.findUniqueOrThrow({
            where: { id: riderA.profileId }
        });
        expect(riderAfterAccept.status).toBe(RiderStatus.ON_DELIVERY);

        // 2. Unauthorized customer & rider cannot track or update
        await request(app)
            .get(`/api/v1/tracking/orders/${orderId}`)
            .set("Authorization", `Bearer ${otherCustomerToken}`)
            .expect(403);
        await request(app)
            .post(`/api/v1/deliveries/${orderId}/pickup`)
            .set("Authorization", `Bearer ${riderB.token}`)
            .expect(403);

        // 3. Rider marks arrived at restaurant
        const arriveRes = await request(app)
            .post(`/api/v1/deliveries/${orderId}/arrive-restaurant`)
            .set("Authorization", `Bearer ${riderA.token}`)
            .send({ latitude: 12.975, longitude: 77.606 })
            .expect(200);
        expect(arriveRes.body.data.delivery.status).toBe(DeliveryStatus.ARRIVED_AT_RESTAURANT);

        // 4. Rider picks up order -> Order OUT_FOR_DELIVERY, Delivery PICKED_UP
        const pickupRes = await request(app)
            .post(`/api/v1/deliveries/${orderId}/pickup`)
            .set("Authorization", `Bearer ${riderA.token}`)
            .send({ latitude: 12.9748, longitude: 77.6075, note: "Picked up warm" })
            .expect(200);
        expect(pickupRes.body.data.orderStatus).toBe(OrderStatus.OUT_FOR_DELIVERY);
        expect(pickupRes.body.data.delivery.status).toBe(DeliveryStatus.PICKED_UP);

        // 5. GPS ingestion: first ping persisted, nearby fast second ping throttled, older ping ignored
        const t1 = new Date().toISOString();
        const loc1 = await request(app)
            .patch("/api/v1/riders/location")
            .set("Authorization", `Bearer ${riderA.token}`)
            .send({ latitude: 12.9735, longitude: 77.62, speedMps: 7.5, heading: 90, recordedAt: t1 })
            .expect(200);
        expect(loc1.body.data.ignored).toBe(false);
        expect(loc1.body.data.activeOrderCount).toBe(1);

        const t2 = new Date(Date.now() + 2_000).toISOString();
        const loc2 = await request(app)
            .patch("/api/v1/riders/location")
            .set("Authorization", `Bearer ${riderA.token}`)
            .send({ latitude: 12.97352, longitude: 77.62002, recordedAt: t2 })
            .expect(200);
        expect(loc2.body.data.ignored).toBe(false);

        const tStale = new Date(Date.now() - 60_000).toISOString();
        const locStale = await request(app)
            .patch("/api/v1/riders/location")
            .set("Authorization", `Bearer ${riderA.token}`)
            .send({ latitude: 12.97, longitude: 77.59, recordedAt: tStale })
            .expect(200);
        expect(locStale.body.data.ignored).toBe(true);
        expect(locStale.body.data.reason).toBe("STALE_LOCATION");

        const historyRes = await request(app)
            .get(`/api/v1/tracking/orders/${orderId}/history`)
            .set("Authorization", `Bearer ${customerToken}`)
            .expect(200);
        expect(historyRes.body.data.points).toHaveLength(1); // throttled 2nd, ignored stale!

        // 6. Customer tracking snapshot includes live rider coords + ETA (no private licence/email)
        const snapRes = await request(app)
            .get(`/api/v1/tracking/orders/${orderId}`)
            .set("Authorization", `Bearer ${customerToken}`)
            .expect(200);
        expect(snapRes.body.data.orderStatus).toBe(OrderStatus.OUT_FOR_DELIVERY);
        expect(snapRes.body.data.rider.location.latitude).toBeCloseTo(12.97352, 4);
        expect(snapRes.body.data.rider.licenceNumber).toBeUndefined();
        expect(snapRes.body.data.eta.phase).toBe("TO_CUSTOMER");
        expect(snapRes.body.data.eta.minutes).toBeGreaterThanOrEqual(1);

        // 7. Single-use SSE ticket works once over live HTTP SSE stream and rejects replay
        const ticketRes = await request(app)
            .post(`/api/v1/tracking/orders/${orderId}/stream-ticket`)
            .set("Authorization", `Bearer ${customerToken}`)
            .expect(201);
        const ticket = ticketRes.body.data.ticket as string;

        const server = app.listen(0);
        try {
            const addr = server.address();
            const port = typeof addr === "object" && addr ? addr.port : 0;

            const firstChunk = await new Promise<string>((resolve, reject) => {
                const req = http.get(
                    `http://127.0.0.1:${port}/api/v1/tracking/orders/${orderId}/stream?ticket=${encodeURIComponent(ticket)}`,
                    (res) => {
                        expect(res.statusCode).toBe(200);
                        expect(res.headers["content-type"]).toContain("text/event-stream");
                        res.once("data", (chunk) => {
                            req.destroy();
                            resolve(chunk.toString("utf8"));
                        });
                    }
                );
                req.on("error", reject);
            });

            expect(firstChunk).toContain("event: tracking.snapshot");

            // Replay ticket must return 401
            await request(app)
                .get(`/api/v1/tracking/orders/${orderId}/stream?ticket=${encodeURIComponent(ticket)}`)
                .expect(401);
        } finally {
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }

        // 8. Rider delivers order -> DELIVERED, Rider AVAILABLE, live GPS hidden
        const deliverRes = await request(app)
            .post(`/api/v1/deliveries/${orderId}/deliver`)
            .set("Authorization", `Bearer ${riderA.token}`)
            .send({ latitude: 12.9716, longitude: 77.6412 })
            .expect(200);
        expect(deliverRes.body.data.orderStatus).toBe(OrderStatus.DELIVERED);
        expect(deliverRes.body.data.delivery.status).toBe(DeliveryStatus.DELIVERED);

        const riderAfterDeliver = await prisma.riderProfile.findUniqueOrThrow({
            where: { id: riderA.profileId }
        });
        expect(riderAfterDeliver.status).toBe(RiderStatus.AVAILABLE);

        const postSnap = await request(app)
            .get(`/api/v1/tracking/orders/${orderId}`)
            .set("Authorization", `Bearer ${customerToken}`)
            .expect(200);
        expect(postSnap.body.data.rider.location).toBeNull();
        expect(postSnap.body.data.eta.phase).toBe("COMPLETED");

        // Owner restaurant can also read tracking snapshot
        await request(app)
            .get(`/api/v1/tracking/orders/${orderId}`)
            .set("Authorization", `Bearer ${ownerToken}`)
            .expect(200);
    });

    it("keeps rider ON_DELIVERY across multi-order batch until final order is delivered", async () => {
        const order1 = await seedReadyOrder(true);
        const order2 = await seedReadyOrder(true);

        const offer1 = await createDeliveryOffer({ orderId: order1, riderId: riderA.userId });
        await request(app)
            .post(`/api/v1/dispatch/offers/${offer1.id}/accept`)
            .set("Authorization", `Bearer ${riderA.token}`)
            .expect(200);

        const offer2 = await createDeliveryOffer({ orderId: order2, riderId: riderA.userId });
        await request(app)
            .post(`/api/v1/dispatch/offers/${offer2.id}/accept`)
            .set("Authorization", `Bearer ${riderA.token}`)
            .expect(200);

        await request(app)
            .post(`/api/v1/deliveries/${order1}/pickup`)
            .set("Authorization", `Bearer ${riderA.token}`)
            .expect(200);
        await request(app)
            .post(`/api/v1/deliveries/${order1}/deliver`)
            .set("Authorization", `Bearer ${riderA.token}`)
            .expect(200);

        const midRider = await prisma.riderProfile.findUniqueOrThrow({
            where: { id: riderA.profileId }
        });
        expect(midRider.status).toBe(RiderStatus.ON_DELIVERY);

        // Also verify PATCH /orders/:id/status syncs Delivery & RiderProfile identically!
        await request(app)
            .patch(`/api/v1/orders/${order2}/status`)
            .set("Authorization", `Bearer ${riderA.token}`)
            .send({ status: OrderStatus.OUT_FOR_DELIVERY })
            .expect(200);
        await request(app)
            .patch(`/api/v1/orders/${order2}/status`)
            .set("Authorization", `Bearer ${riderA.token}`)
            .send({ status: OrderStatus.DELIVERED })
            .expect(200);

        const del2 = await prisma.delivery.findUniqueOrThrow({ where: { orderId: order2 } });
        expect(del2.status).toBe(DeliveryStatus.DELIVERED);

        const finalRider = await prisma.riderProfile.findUniqueOrThrow({
            where: { id: riderA.profileId }
        });
        expect(finalRider.status).toBe(RiderStatus.AVAILABLE);
    });
});
