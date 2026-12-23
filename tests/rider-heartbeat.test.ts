import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../src/app.js";
import { prisma } from "../src/config/database.js";
import { redis } from "../src/config/redis.js";
import { signAccessToken } from "../src/lib/jwt.js";
import { RiderStatus, Role, UserStatus } from "../src/generated/prisma/enums.js";
import {
    RIDER_ERROR_CODES,
    RIDER_HEARTBEAT_TTL_SECONDS,
    RIDER_REDIS_KEYS
} from "../src/modules/riders/rider.constants.js";
import {
    getRiderConnectivityStatus,
    isRiderHeartbeatActive,
    updateRiderLocation
} from "../src/modules/riders/rider.service.js";

function issueToken(userId: string, role: Role): string {
    return signAccessToken({
        sub: userId,
        role,
        sid: randomUUID()
    }).token;
}

describe("Rider Heartbeat Management Integration", () => {
    const runId = randomUUID().slice(0, 8);
    const createdUserIds: string[] = [];
    const createdRiderProfileIds: string[] = [];

    let riderUserId = "";
    let riderProfileId = "";
    let riderToken = "";

    let noProfileRiderId = "";
    let noProfileRiderToken = "";

    let customerId = "";
    let customerToken = "";

    beforeAll(async () => {
        await prisma.$connect();
        await redis.connect();

        const [riderUser, noProfileRider, customer] = await Promise.all([
            prisma.user.create({
                data: {
                    name: "Heartbeat Rider",
                    email: `hb-rider-${runId}@example.com`,
                    passwordHash: "hashed-password",
                    role: Role.RIDER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "No Profile Rider",
                    email: `hb-noprofile-${runId}@example.com`,
                    passwordHash: "hashed-password",
                    role: Role.RIDER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Heartbeat Customer",
                    email: `hb-customer-${runId}@example.com`,
                    passwordHash: "hashed-password",
                    role: Role.CUSTOMER,
                    status: UserStatus.ACTIVE
                }
            })
        ]);

        riderUserId = riderUser.id;
        noProfileRiderId = noProfileRider.id;
        customerId = customer.id;
        createdUserIds.push(riderUserId, noProfileRiderId, customerId);

        riderToken = issueToken(riderUserId, Role.RIDER);
        noProfileRiderToken = issueToken(noProfileRiderId, Role.RIDER);
        customerToken = issueToken(customerId, Role.CUSTOMER);

        const profile = await prisma.riderProfile.create({
            data: {
                userId: riderUserId,
                licenceNumber: `LIC-HB-${runId}`,
                vehicleModel: "Activa 6G",
                vehicleRegistration: `KA01HB${runId.slice(0, 4).toUpperCase()}`,
                status: RiderStatus.OFFLINE
            }
        });

        riderProfileId = profile.id;
        createdRiderProfileIds.push(riderProfileId);
    });

    afterAll(async () => {
        if (createdRiderProfileIds.length > 0) {
            await redis.del(
                ...createdRiderProfileIds.map((id) => RIDER_REDIS_KEYS.heartbeat(id))
            );
            await redis.zrem(RIDER_REDIS_KEYS.LOCATIONS, ...createdRiderProfileIds);
        }

        if (createdUserIds.length > 0) {
            await prisma.user.deleteMany({
                where: { id: { in: createdUserIds } }
            });
        }

        await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    });

    it("rejects unauthenticated and non-RIDER heartbeat requests", async () => {
        const unauthRes = await request(app).post("/api/v1/riders/heartbeat");
        expect(unauthRes.status).toBe(401);

        const customerRes = await request(app)
            .post("/api/v1/riders/heartbeat")
            .set("Authorization", `Bearer ${customerToken}`);
        expect(customerRes.status).toBe(403);
    });

    it("rejects heartbeat when rider profile does not exist", async () => {
        const res = await request(app)
            .post("/api/v1/riders/heartbeat")
            .set("Authorization", `Bearer ${noProfileRiderToken}`);

        expect(res.status).toBe(404);
        expect(res.body.code).toBe(RIDER_ERROR_CODES.RIDER_PROFILE_NOT_FOUND);
    });

    it("rejects heartbeat when rider is OFFLINE", async () => {
        const res = await request(app)
            .post("/api/v1/riders/heartbeat")
            .set("Authorization", `Bearer ${riderToken}`);

        expect(res.status).toBe(409);
        expect(res.body.code).toBe(RIDER_ERROR_CODES.RIDER_NOT_ONLINE);
        expect(await isRiderHeartbeatActive(riderProfileId)).toBe(false);
    });

    it("initializes heartbeat key with TTL when rider switches to AVAILABLE", async () => {
        const res = await request(app)
            .patch("/api/v1/riders/availability")
            .set("Authorization", `Bearer ${riderToken}`)
            .send({ status: RiderStatus.AVAILABLE });

        expect(res.status).toBe(200);
        expect(res.body.data.status).toBe(RiderStatus.AVAILABLE);

        const key = RIDER_REDIS_KEYS.heartbeat(riderProfileId);
        const ttl = await redis.ttl(key);
        expect(ttl).toBeGreaterThan(0);
        expect(ttl).toBeLessThanOrEqual(RIDER_HEARTBEAT_TTL_SECONDS);
        expect(await isRiderHeartbeatActive(riderProfileId)).toBe(true);
        expect(await getRiderConnectivityStatus(riderProfileId)).toBe("ACTIVE");
    });

    it("refreshes heartbeat key and TTL via POST /api/v1/riders/heartbeat", async () => {
        const key = RIDER_REDIS_KEYS.heartbeat(riderProfileId);
        await redis.expire(key, 5);
        expect(await redis.ttl(key)).toBeLessThanOrEqual(5);

        const res = await request(app)
            .post("/api/v1/riders/heartbeat")
            .set("Authorization", `Bearer ${riderToken}`);

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            success: true,
            message: "Heartbeat received",
            data: {
                status: "ACTIVE",
                expiresIn: RIDER_HEARTBEAT_TTL_SECONDS
            }
        });

        const ttl = await redis.ttl(key);
        expect(ttl).toBeGreaterThan(5);
        expect(ttl).toBeLessThanOrEqual(RIDER_HEARTBEAT_TTL_SECONDS);
    });

    it("reports STALE after expiration without changing PostgreSQL availability", async () => {
        const key = RIDER_REDIS_KEYS.heartbeat(riderProfileId);
        await redis.del(key);

        expect(await isRiderHeartbeatActive(riderProfileId)).toBe(false);
        expect(await getRiderConnectivityStatus(riderProfileId)).toBe("STALE");

        const profile = await prisma.riderProfile.findUnique({
            where: { id: riderProfileId },
            select: { status: true }
        });
        expect(profile?.status).toBe(RiderStatus.AVAILABLE);
    });

    it("refreshes heartbeat on location update", async () => {
        const key = RIDER_REDIS_KEYS.heartbeat(riderProfileId);
        await redis.del(key);
        expect(await isRiderHeartbeatActive(riderProfileId)).toBe(false);

        await updateRiderLocation(
            { id: riderUserId, role: Role.RIDER },
            { latitude: 12.9716, longitude: 77.5946 }
        );

        const ttl = await redis.ttl(key);
        expect(ttl).toBeGreaterThan(0);
        expect(ttl).toBeLessThanOrEqual(RIDER_HEARTBEAT_TTL_SECONDS);
        expect(await getRiderConnectivityStatus(riderProfileId)).toBe("ACTIVE");
    });

    it("allows heartbeat while rider is ON_DELIVERY", async () => {
        await prisma.riderProfile.update({
            where: { id: riderProfileId },
            data: { status: RiderStatus.ON_DELIVERY }
        });
        await redis.del(RIDER_REDIS_KEYS.heartbeat(riderProfileId));

        const res = await request(app)
            .post("/api/v1/riders/heartbeat")
            .set("Authorization", `Bearer ${riderToken}`);

        expect(res.status).toBe(200);
        expect(res.body.data).toEqual({
            status: "ACTIVE",
            expiresIn: RIDER_HEARTBEAT_TTL_SECONDS
        });
        expect(await isRiderHeartbeatActive(riderProfileId)).toBe(true);

        // Restore AVAILABLE so the OFFLINE transition test below can proceed.
        await prisma.riderProfile.update({
            where: { id: riderProfileId },
            data: { status: RiderStatus.AVAILABLE }
        });
    });

    it("deletes heartbeat key when rider switches to OFFLINE", async () => {
        expect(await isRiderHeartbeatActive(riderProfileId)).toBe(true);

        const res = await request(app)
            .patch("/api/v1/riders/availability")
            .set("Authorization", `Bearer ${riderToken}`)
            .send({ status: RiderStatus.OFFLINE });

        expect(res.status).toBe(200);
        expect(res.body.data.status).toBe(RiderStatus.OFFLINE);
        expect(await isRiderHeartbeatActive(riderProfileId)).toBe(false);
        expect(await getRiderConnectivityStatus(riderProfileId)).toBe("STALE");
    });
});
