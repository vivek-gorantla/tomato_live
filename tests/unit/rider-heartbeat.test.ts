import { jest } from "@jest/globals";
import { RiderStatus, Role } from "../../src/generated/prisma/enums.js";
import {
    RIDER_ERROR_CODES,
    RIDER_HEARTBEAT_TTL_SECONDS,
    RIDER_REDIS_KEYS
} from "../../src/modules/riders/rider.constants.js";

const mockFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUpdateMany = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRedisSet = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRedisDel = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRedisExists = jest.fn<(...args: unknown[]) => Promise<number>>();
const mockRedisGeoadd = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRedisEval = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRedisSmembers = jest.fn<(...args: unknown[]) => Promise<string[]>>();
const mockDeliveryFindMany = jest.fn<(...args: unknown[]) => Promise<unknown[]>>();
const mockLoggerWarn = jest.fn();
const mockLoggerInfo = jest.fn();
const mockLoggerDebug = jest.fn();

jest.unstable_mockModule("../../src/config/database.js", () => ({
    prisma: {
        riderProfile: {
            findUnique: mockFindUnique,
            updateMany: mockUpdateMany
        },
        delivery: {
            findMany: mockDeliveryFindMany
        }
    }
}));

jest.unstable_mockModule("../../src/config/redis.js", () => ({
    redis: {
        set: mockRedisSet,
        del: mockRedisDel,
        exists: mockRedisExists,
        geoadd: mockRedisGeoadd,
        eval: mockRedisEval,
        smembers: mockRedisSmembers
    }
}));

jest.unstable_mockModule("../../src/config/logger.js", () => ({
    logger: {
        warn: mockLoggerWarn,
        info: mockLoggerInfo,
        debug: mockLoggerDebug
    }
}));

const {
    getRiderConnectivityStatus,
    isRiderHeartbeatActive,
    recordRiderHeartbeat,
    updateRiderAvailability,
    updateRiderLocation
} = await import("../../src/modules/riders/rider.service.js");

describe("rider heartbeat service (unit)", () => {
    const riderActor = { id: "user-1", role: Role.RIDER };
    const riderProfileId = "rider-123";
    const heartbeatKey = RIDER_REDIS_KEYS.heartbeat(riderProfileId);

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("rejects non-RIDER actors with 403 UNAUTHORIZED_RIDER", async () => {
        await expect(
            recordRiderHeartbeat({ id: "cust-1", role: Role.CUSTOMER })
        ).rejects.toMatchObject({
            statusCode: 403,
            code: RIDER_ERROR_CODES.UNAUTHORIZED_RIDER
        });
        expect(mockFindUnique).not.toHaveBeenCalled();
    });

    it("rejects heartbeat when profile is missing", async () => {
        mockFindUnique.mockResolvedValue(null);

        await expect(recordRiderHeartbeat(riderActor)).rejects.toMatchObject({
            statusCode: 404,
            code: RIDER_ERROR_CODES.RIDER_PROFILE_NOT_FOUND
        });
        expect(mockRedisSet).not.toHaveBeenCalled();
    });

    it("rejects heartbeat when rider is OFFLINE", async () => {
        mockFindUnique.mockResolvedValue({
            id: riderProfileId,
            status: RiderStatus.OFFLINE
        });

        await expect(recordRiderHeartbeat(riderActor)).rejects.toMatchObject({
            statusCode: 409,
            code: RIDER_ERROR_CODES.RIDER_NOT_ONLINE
        });
        expect(mockRedisSet).not.toHaveBeenCalled();
    });

    it("sets heartbeat key with 60s TTL when AVAILABLE or ON_DELIVERY", async () => {
        for (const status of [RiderStatus.AVAILABLE, RiderStatus.ON_DELIVERY]) {
            jest.clearAllMocks();
            mockFindUnique.mockResolvedValue({ id: riderProfileId, status });
            mockRedisSet.mockResolvedValue("OK");

            const result = await recordRiderHeartbeat(riderActor);

            expect(result).toEqual({
                status: "ACTIVE",
                expiresIn: RIDER_HEARTBEAT_TTL_SECONDS
            });
            expect(mockRedisSet).toHaveBeenCalledWith(
                heartbeatKey,
                expect.stringMatching(/^\d+$/),
                "EX",
                RIDER_HEARTBEAT_TTL_SECONDS
            );
        }
    });

    it("returns ACTIVE when heartbeat exists and STALE when expired", async () => {
        mockRedisExists.mockResolvedValueOnce(1);
        expect(await isRiderHeartbeatActive(riderProfileId)).toBe(true);

        mockRedisExists.mockResolvedValueOnce(1);
        expect(await getRiderConnectivityStatus(riderProfileId)).toBe("ACTIVE");

        mockRedisExists.mockResolvedValueOnce(0);
        expect(await isRiderHeartbeatActive(riderProfileId)).toBe(false);

        mockRedisExists.mockResolvedValueOnce(0);
        expect(await getRiderConnectivityStatus(riderProfileId)).toBe("STALE");
    });

    it("initializes heartbeat on transition to AVAILABLE and logs warning on Redis failure", async () => {
        mockFindUnique.mockResolvedValue({
            id: riderProfileId,
            status: RiderStatus.OFFLINE
        });
        mockUpdateMany.mockResolvedValue({ count: 1 });
        mockRedisSet.mockResolvedValue("OK");

        await updateRiderAvailability(riderActor, { status: RiderStatus.AVAILABLE });
        expect(mockRedisSet).toHaveBeenCalledWith(
            heartbeatKey,
            expect.stringMatching(/^\d+$/),
            "EX",
            RIDER_HEARTBEAT_TTL_SECONDS
        );

        jest.clearAllMocks();
        mockFindUnique.mockResolvedValue({
            id: riderProfileId,
            status: RiderStatus.OFFLINE
        });
        mockUpdateMany.mockResolvedValue({ count: 1 });
        mockRedisSet.mockRejectedValue(new Error("Redis unavailable"));

        await expect(
            updateRiderAvailability(riderActor, { status: RiderStatus.AVAILABLE })
        ).resolves.toEqual({ status: RiderStatus.AVAILABLE });
        expect(mockLoggerWarn).toHaveBeenCalledTimes(1);
    });

    it("deletes heartbeat on transition to OFFLINE", async () => {
        mockFindUnique.mockResolvedValue({
            id: riderProfileId,
            status: RiderStatus.AVAILABLE
        });
        mockUpdateMany.mockResolvedValue({ count: 1 });
        mockRedisDel.mockResolvedValue(1);

        await updateRiderAvailability(riderActor, { status: RiderStatus.OFFLINE });
        expect(mockRedisDel).toHaveBeenCalledWith(heartbeatKey);
    });

    it("refreshes heartbeat key when updating location", async () => {
        mockFindUnique.mockResolvedValue({
            id: riderProfileId,
            status: RiderStatus.ON_DELIVERY
        });
        mockRedisEval.mockResolvedValue(1);
        mockRedisSmembers.mockResolvedValue([]);
        mockDeliveryFindMany.mockResolvedValue([]);

        await updateRiderLocation(riderActor, {
            latitude: 12.9716,
            longitude: 77.5946
        });

        expect(mockRedisEval).toHaveBeenCalledWith(
            expect.stringContaining("GEOADD"),
            3,
            expect.stringContaining(riderProfileId),
            RIDER_REDIS_KEYS.LOCATIONS,
            heartbeatKey,
            expect.stringMatching(/^\d+$/),
            riderProfileId,
            "12.9716",
            "77.5946",
            "",
            "",
            "",
            expect.any(String),
            String(RIDER_HEARTBEAT_TTL_SECONDS),
            expect.stringMatching(/^\d+$/)
        );
    });
});
