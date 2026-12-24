import { jest } from "@jest/globals";
import { OrderStatus, RiderStatus, Role, UserStatus } from "../../src/generated/prisma/enums.js";
import {
    MAX_REDIS_GEO_LATITUDE,
    RIDER_ACTIVE_ORDER_STATUSES,
    RIDER_REDIS_KEYS
} from "../../src/modules/riders/rider.constants.js";
import {
    DISPATCH_CONFIG,
    DISPATCH_ERROR_CODES
} from "../../src/modules/dispatch/dispatch.constants.js";

const mockGeosearch = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockPipelineExists = jest.fn<(...args: unknown[]) => unknown>();
const mockPipelineExec = jest.fn<() => Promise<[Error | null, unknown][] | null>>();
const mockPipeline = jest.fn(() => ({
    exists: mockPipelineExists.mockReturnThis(),
    exec: mockPipelineExec
}));
const mockRiderProfileFindMany = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOrderGroupBy = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockLoggerWarn = jest.fn();
const mockLoggerError = jest.fn();
const mockLoggerDebug = jest.fn();

jest.unstable_mockModule("../../src/config/redis.js", () => ({
    redis: {
        geosearch: mockGeosearch,
        pipeline: mockPipeline
    }
}));

jest.unstable_mockModule("../../src/config/database.js", () => ({
    prisma: {
        riderProfile: {
            findMany: mockRiderProfileFindMany
        },
        order: {
            groupBy: mockOrderGroupBy
        }
    }
}));

jest.unstable_mockModule("../../src/config/logger.js", () => ({
    logger: {
        warn: mockLoggerWarn,
        error: mockLoggerError,
        debug: mockLoggerDebug
    }
}));

const {
    filterActiveRiders,
    filterAvailableRiders,
    filterRidersByCapacity,
    findNearByRiders
} = await import("../../src/modules/dispatch/dispatch.service.js");

describe("dispatch service (unit)", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe("findNearByRiders", () => {
        it("rejects out-of-range or non-finite coordinates with 400 INVALID_COORDINATES", async () => {
            await expect(
                findNearByRiders({ latitude: MAX_REDIS_GEO_LATITUDE + 1, longitude: 77.59 })
            ).rejects.toMatchObject({
                statusCode: 400,
                code: DISPATCH_ERROR_CODES.INVALID_COORDINATES
            });

            await expect(
                findNearByRiders({ latitude: 12.97, longitude: 181 })
            ).rejects.toMatchObject({
                statusCode: 400,
                code: DISPATCH_ERROR_CODES.INVALID_COORDINATES
            });

            await expect(
                findNearByRiders({ latitude: Number.NaN, longitude: 77.59 })
            ).rejects.toMatchObject({
                statusCode: 400,
                code: DISPATCH_ERROR_CODES.INVALID_COORDINATES
            });

            expect(mockGeosearch).not.toHaveBeenCalled();
            expect(mockLoggerWarn).toHaveBeenCalledTimes(3);
        });

        it("queries Redis GEOSEARCH and maps results with numeric distanceKm", async () => {
            mockGeosearch.mockResolvedValue([
                ["profile-1", "0.85"],
                ["profile-2", "2.4"]
            ]);

            const result = await findNearByRiders({ latitude: 12.9716, longitude: 77.5946 });

            expect(mockGeosearch).toHaveBeenCalledWith(
                RIDER_REDIS_KEYS.LOCATIONS,
                "FROMLONLAT",
                77.5946,
                12.9716,
                "BYRADIUS",
                DISPATCH_CONFIG.MAX_SEARCH_RADIUS_KM,
                "km",
                "WITHDIST",
                "ASC"
            );
            expect(result).toEqual([
                { riderId: "profile-1", distanceKm: 0.85 },
                { riderId: "profile-2", distanceKm: 2.4 }
            ]);
            expect(mockLoggerDebug).toHaveBeenCalledTimes(1);
        });

        it("throws 503 RIDER_DISCOVERY_FAILED when Redis geosearch fails", async () => {
            mockGeosearch.mockRejectedValue(new Error("Redis down"));

            await expect(
                findNearByRiders({ latitude: 12.9716, longitude: 77.5946 })
            ).rejects.toMatchObject({
                statusCode: 503,
                code: DISPATCH_ERROR_CODES.RIDER_DISCOVERY_FAILED
            });
            expect(mockLoggerError).toHaveBeenCalledTimes(1);
        });
    });

    describe("filterActiveRiders", () => {
        it("returns empty array without calling Redis when input is empty", async () => {
            expect(await filterActiveRiders([])).toEqual([]);
            expect(mockPipeline).not.toHaveBeenCalled();
        });

        it("keeps only riders with active heartbeat keys and preserves order", async () => {
            const riders = [
                { riderId: "profile-1", distanceKm: 0.8 },
                { riderId: "profile-2", distanceKm: 1.5 },
                { riderId: "profile-3", distanceKm: 2.3 }
            ];
            mockPipelineExec.mockResolvedValue([
                [null, 1],
                [null, 0],
                [null, 1]
            ]);

            const result = await filterActiveRiders(riders);

            expect(mockPipelineExists).toHaveBeenCalledWith(
                RIDER_REDIS_KEYS.heartbeat("profile-1")
            );
            expect(mockPipelineExists).toHaveBeenCalledWith(
                RIDER_REDIS_KEYS.heartbeat("profile-2")
            );
            expect(mockPipelineExists).toHaveBeenCalledWith(
                RIDER_REDIS_KEYS.heartbeat("profile-3")
            );
            expect(result).toEqual([
                { riderId: "profile-1", distanceKm: 0.8 },
                { riderId: "profile-3", distanceKm: 2.3 }
            ]);
            expect(mockLoggerDebug).toHaveBeenCalledTimes(1);
        });

        it("throws 503 RIDER_DISCOVERY_FAILED on pipeline command error or length mismatch", async () => {
            const riders = [{ riderId: "profile-1", distanceKm: 0.8 }];

            mockPipelineExec.mockResolvedValue([[new Error("Command failed"), null]]);
            await expect(filterActiveRiders(riders)).rejects.toMatchObject({
                statusCode: 503,
                code: DISPATCH_ERROR_CODES.RIDER_DISCOVERY_FAILED
            });

            mockPipelineExec.mockResolvedValue([]);
            await expect(filterActiveRiders(riders)).rejects.toMatchObject({
                statusCode: 503,
                code: DISPATCH_ERROR_CODES.RIDER_DISCOVERY_FAILED
            });
            expect(mockLoggerError).toHaveBeenCalledTimes(2);
        });
    });

    describe("filterAvailableRiders", () => {
        it("returns empty array without querying Prisma when input is empty", async () => {
            expect(await filterAvailableRiders([])).toEqual([]);
            expect(mockRiderProfileFindMany).not.toHaveBeenCalled();
        });

        it("queries by RiderProfile.id and filters to AVAILABLE/ON_DELIVERY active RIDER users", async () => {
            const riders = [
                { riderId: "profile-1", distanceKm: 0.8 },
                { riderId: "profile-2", distanceKm: 1.5 },
                { riderId: "profile-3", distanceKm: 2.3 }
            ];
            mockRiderProfileFindMany.mockResolvedValue([
                { id: "profile-1" },
                { id: "profile-3" }
            ]);

            const result = await filterAvailableRiders(riders);

            expect(mockRiderProfileFindMany).toHaveBeenCalledWith({
                where: {
                    id: { in: ["profile-1", "profile-2", "profile-3"] },
                    status: { in: [RiderStatus.AVAILABLE, RiderStatus.ON_DELIVERY] },
                    user: {
                        is: {
                            role: Role.RIDER,
                            status: UserStatus.ACTIVE
                        }
                    }
                },
                select: { id: true }
            });
            expect(result).toEqual([
                { riderId: "profile-1", distanceKm: 0.8 },
                { riderId: "profile-3", distanceKm: 2.3 }
            ]);
            expect(mockLoggerDebug).toHaveBeenCalledTimes(1);
        });
    });

    describe("filterRidersByCapacity", () => {
        it("returns empty array without querying Prisma when input is empty", async () => {
            expect(await filterRidersByCapacity([])).toEqual([]);
            expect(mockRiderProfileFindMany).not.toHaveBeenCalled();
            expect(mockOrderGroupBy).not.toHaveBeenCalled();
        });

        it("returns empty array when no matching rider profiles exist", async () => {
            mockRiderProfileFindMany.mockResolvedValue([]);

            const result = await filterRidersByCapacity([
                { riderId: "missing-profile", distanceKm: 1.0 }
            ]);

            expect(result).toEqual([]);
            expect(mockOrderGroupBy).not.toHaveBeenCalled();
        });

        it("maps RiderProfile.id to User.id, counts active orders, and excludes full riders", async () => {
            const riders = [
                { riderId: "profile-1", distanceKm: 0.5 }, // 0 orders -> eligible (cap 2)
                { riderId: "profile-2", distanceKm: 1.0 }, // 1 order  -> eligible (cap 1)
                { riderId: "profile-3", distanceKm: 1.5 }, // 2 orders -> excluded
                { riderId: "profile-missing", distanceKm: 2.0 } // missing -> skipped
            ];

            mockRiderProfileFindMany.mockResolvedValue([
                { id: "profile-1", userId: "user-1" },
                { id: "profile-2", userId: "user-2" },
                { id: "profile-3", userId: "user-3" }
            ]);

            mockOrderGroupBy.mockResolvedValue([
                { riderId: "user-2", _count: { _all: 1 } },
                { riderId: "user-3", _count: { _all: 2 } }
            ]);

            const result = await filterRidersByCapacity(riders);

            expect(mockOrderGroupBy).toHaveBeenCalledWith({
                by: ["riderId"],
                where: {
                    riderId: { in: ["user-1", "user-2", "user-3"] },
                    status: { in: [...RIDER_ACTIVE_ORDER_STATUSES] as OrderStatus[] }
                },
                _count: { _all: true }
            });
            expect(result).toEqual([
                {
                    riderId: "profile-1",
                    userId: "user-1",
                    distanceKm: 0.5,
                    activeOrderCount: 0,
                    availableCapacity: 2
                },
                {
                    riderId: "profile-2",
                    userId: "user-2",
                    distanceKm: 1.0,
                    activeOrderCount: 1,
                    availableCapacity: 1
                }
            ]);
            expect(mockLoggerDebug).toHaveBeenCalledTimes(1);
        });
    });
});
