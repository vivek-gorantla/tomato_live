import { jest } from "@jest/globals";
import { DeliveryStatus } from "../../src/generated/prisma/enums.js";

const mockPipeline = {
    sadd: jest.fn().mockReturnThis(),
    hset: jest.fn().mockReturnThis(),
    expire: jest.fn().mockReturnThis(),
    lpush: jest.fn().mockReturnThis(),
    ltrim: jest.fn().mockReturnThis(),
    publish: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue([])
};

const mockRedis = {
    eval: jest.fn(),
    smembers: jest.fn(),
    srem: jest.fn().mockResolvedValue(1),
    hgetall: jest.fn(),
    incr: jest.fn().mockResolvedValue(1),
    get: jest.fn().mockResolvedValue("1"),
    set: jest.fn().mockResolvedValue("OK"),
    pipeline: jest.fn(() => mockPipeline)
};

const mockPrisma = {
    delivery: {
        findMany: jest.fn(),
        update: jest.fn()
    },
    deliveryLocationPoint: {
        create: jest.fn()
    },
    order: {
        findUnique: jest.fn().mockResolvedValue(null)
    },
    $transaction: jest.fn().mockResolvedValue([])
};

jest.unstable_mockModule("../../src/config/redis.js", () => ({
    redis: mockRedis
}));

jest.unstable_mockModule("../../src/config/database.js", () => ({
    prisma: mockPrisma
}));

const { ingestRiderLocation } = await import(
    "../../src/modules/tracking/location-ingestion.service.js"
);

describe("Location ingestion service", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("ignores stale out-of-order GPS updates returned by Redis Lua guard", async () => {
        mockRedis.eval.mockResolvedValueOnce(0);

        const result = await ingestRiderLocation("profile-1", {
            latitude: 12.9716,
            longitude: 77.5946,
            recordedAt: "2026-12-24T10:00:00.000Z"
        });

        expect(result.ignored).toBe(true);
        expect(result.reason).toBe("STALE_LOCATION");
        expect(mockRedis.smembers).not.toHaveBeenCalled();
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it("fans out active order updates and persists breadcrumb on first ping", async () => {
        mockRedis.eval.mockResolvedValueOnce(1);
        mockRedis.smembers.mockResolvedValueOnce(["order-1"]);
        mockRedis.hgetall.mockResolvedValueOnce({}); // no previous persist marker -> persist!
        mockPrisma.delivery.findMany.mockResolvedValueOnce([
            {
                id: "del-1",
                orderId: "order-1",
                status: DeliveryStatus.PICKED_UP,
                pickupLatitude: 12.975,
                pickupLongitude: 77.606,
                dropoffLatitude: 12.9716,
                dropoffLongitude: 77.6412
            }
        ]);

        const result = await ingestRiderLocation("profile-1", {
            latitude: 12.973,
            longitude: 77.62,
            speedMps: 7.5,
            heading: 90
        });

        expect(result.ignored).toBe(false);
        expect(result.activeOrderCount).toBe(1);
        expect(mockPipeline.publish).toHaveBeenCalledTimes(1);
        expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
        expect(mockPipeline.hset).toHaveBeenCalledTimes(1);
    });

    it("throttles Postgres breadcrumb write when < 15s and < 50m moved", async () => {
        const now = Date.now();
        mockRedis.eval.mockResolvedValueOnce(1);
        mockRedis.smembers.mockResolvedValueOnce(["order-1"]);
        mockRedis.hgetall.mockResolvedValueOnce({
            latitude: "12.973",
            longitude: "77.62",
            savedAt: String(now - 3_000) // only 3s ago
        });
        mockPrisma.delivery.findMany.mockResolvedValueOnce([
            {
                id: "del-1",
                orderId: "order-1",
                status: DeliveryStatus.PICKED_UP,
                pickupLatitude: 12.975,
                pickupLongitude: 77.606,
                dropoffLatitude: 12.9716,
                dropoffLongitude: 77.6412
            }
        ]);

        const result = await ingestRiderLocation("profile-1", {
            latitude: 12.97305, // ~5.5 meters away
            longitude: 77.62005
        });

        expect(result.ignored).toBe(false);
        expect(result.activeOrderCount).toBe(1);
        expect(mockPipeline.publish).toHaveBeenCalledTimes(1); // SSE still fires live!
        expect(mockPrisma.$transaction).not.toHaveBeenCalled(); // Postgres throttled!
    });
});
