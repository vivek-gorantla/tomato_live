import {
    OrderStatus,
    RiderStatus,
    Role,
    UserStatus
} from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { redis } from "../../config/redis.js";
import { logger } from "../../config/logger.js";
import { AppError } from "../../shared/errors/app-error.js";
import {
    MAX_REDIS_GEO_LATITUDE,
    RIDER_ACTIVE_ORDER_STATUSES,
    RIDER_REDIS_KEYS
} from "../riders/rider.constants.js";
import { DISPATCH_CONFIG, DISPATCH_ERROR_CODES } from "./dispatch.constants.js";
import type { Coordinates, EligibleRider, NearByRider } from "./dispatch.types.js";

function validateCoordinates(coordinates: Coordinates): void {
    const { latitude, longitude } = coordinates;

    const isLatitudeValid =
        Number.isFinite(latitude) &&
        latitude >= -MAX_REDIS_GEO_LATITUDE &&
        latitude <= MAX_REDIS_GEO_LATITUDE;
    const isLongitudeValid =
        Number.isFinite(longitude) &&
        longitude >= -180 &&
        longitude <= 180;

    if (!isLatitudeValid || !isLongitudeValid) {
        logger.warn(
            { latitude, longitude },
            "Rejected invalid coordinates for rider discovery"
        );
        throw new AppError(
            400,
            `Invalid coordinates: latitude must be within [-${MAX_REDIS_GEO_LATITUDE}, ${MAX_REDIS_GEO_LATITUDE}] and longitude within [-180, 180]`,
            DISPATCH_ERROR_CODES.INVALID_COORDINATES
        );
    }
}

export async function findNearByRiders(
    coordinates: Coordinates
): Promise<NearByRider[]> {
    validateCoordinates(coordinates);

    const { latitude, longitude } = coordinates;

    try {
        const results = (await redis.geosearch(
            RIDER_REDIS_KEYS.LOCATIONS,
            "FROMLONLAT",
            longitude,
            latitude,
            "BYRADIUS",
            DISPATCH_CONFIG.MAX_SEARCH_RADIUS_KM,
            "km",
            "WITHDIST",
            "ASC"
        )) as [string, string][];

        const nearbyRiders = results.map(([riderId, distance]) => ({
            riderId,
            distanceKm: Number(distance)
        }));

        logger.debug(
            {
                latitude,
                longitude,
                radiusKm: DISPATCH_CONFIG.MAX_SEARCH_RADIUS_KM,
                nearbyCount: nearbyRiders.length
            },
            "Searched nearby riders in Redis"
        );

        return nearbyRiders;
    } catch (error) {
        logger.error(
            { err: error, latitude, longitude },
            "Failed to search nearby riders in Redis"
        );
        throw new AppError(
            503,
            "Rider discovery service temporarily unavailable",
            DISPATCH_ERROR_CODES.RIDER_DISCOVERY_FAILED
        );
    }
}

export async function filterActiveRiders(
    riders: NearByRider[]
): Promise<NearByRider[]> {
    if (riders.length === 0) {
        return [];
    }

    try {
        const pipeline = redis.pipeline();
        for (const rider of riders) {
            pipeline.exists(RIDER_REDIS_KEYS.heartbeat(rider.riderId));
        }

        const results = await pipeline.exec();
        if (!results || results.length !== riders.length) {
            throw new Error("Unexpected Redis pipeline response while checking heartbeats");
        }

        const activeRiders = riders.filter((_, index) => {
            const [error, exists] = results[index];
            if (error) {
                throw error;
            }
            return exists === 1;
        });

        logger.debug(
            {
                inputCount: riders.length,
                activeCount: activeRiders.length,
                staleCount: riders.length - activeRiders.length
            },
            "Filtered riders by Redis heartbeat"
        );

        return activeRiders;
    } catch (error) {
        logger.error(
            { err: error, riderCount: riders.length },
            "Failed to check rider heartbeats in Redis"
        );
        throw new AppError(
            503,
            "Rider discovery service temporarily unavailable",
            DISPATCH_ERROR_CODES.RIDER_DISCOVERY_FAILED
        );
    }
}

export async function filterAvailableRiders(
    riders: NearByRider[]
): Promise<NearByRider[]> {
    if (riders.length === 0) {
        return [];
    }

    const riderProfileIds = riders.map((rider) => rider.riderId);

    const availableRiderProfiles = await prisma.riderProfile.findMany({
        where: {
            id: {
                in: riderProfileIds
            },
            status: {
                in: [RiderStatus.AVAILABLE, RiderStatus.ON_DELIVERY]
            },
            user: {
                is: {
                    role: Role.RIDER,
                    status: UserStatus.ACTIVE
                }
            }
        },
        select: { id: true }
    });

    const availableRiderIds = new Set(
        availableRiderProfiles.map((rider) => rider.id)
    );

    const availableRiders = riders.filter((rider) =>
        availableRiderIds.has(rider.riderId)
    );

    logger.debug(
        {
            inputCount: riders.length,
            availableCount: availableRiders.length,
            unavailableCount: riders.length - availableRiders.length
        },
        "Filtered riders by availability and account status"
    );

    return availableRiders;
}

export async function filterRidersByCapacity(
    riders: NearByRider[]
): Promise<EligibleRider[]> {
    if (riders.length === 0) {
        return [];
    }

    const riderProfileIds = riders.map((rider) => rider.riderId);

    // Redis stores RiderProfile.id, while Order.riderId references User.id.
    const riderProfiles = await prisma.riderProfile.findMany({
        where: {
            id: {
                in: riderProfileIds
            }
        },
        select: {
            id: true,
            userId: true,
            capacity: true
        }
    });

    if (riderProfiles.length === 0) {
        logger.debug(
            { inputCount: riders.length, eligibleCount: 0, missingProfileCount: riders.length },
            "No rider profiles found while filtering by capacity"
        );
        return [];
    }

    const profileMap = new Map(
        riderProfiles.map((profile) => [profile.id, profile])
    );
    const userIds = Array.from(new Set(riderProfiles.map((p) => p.userId)));

    const activeOrderCounts = await prisma.order.groupBy({
        by: ["riderId"],
        where: {
            riderId: {
                in: userIds
            },
            status: {
                in: [...RIDER_ACTIVE_ORDER_STATUSES] as OrderStatus[]
            }
        },
        _count: {
            _all: true
        }
    });

    const orderCountByUserId = new Map<string, number>();
    for (const result of activeOrderCounts) {
        if (result.riderId !== null) {
            orderCountByUserId.set(result.riderId, result._count._all);
        }
    }

    const defaultMaxActiveOrders = DISPATCH_CONFIG.RIDER_MAX_ACTIVE_ORDERS;
    const eligibleRiders: EligibleRider[] = [];
    let missingProfileCount = 0;

    for (const rider of riders) {
        const profile = profileMap.get(rider.riderId);
        if (!profile) {
            missingProfileCount += 1;
            continue;
        }

        const activeOrderCount = orderCountByUserId.get(profile.userId) ?? 0;
        const maxActiveOrders = profile.capacity ?? defaultMaxActiveOrders;
        const availableCapacity = maxActiveOrders - activeOrderCount;

        if (availableCapacity > 0) {
            eligibleRiders.push({
                ...rider,
                userId: profile.userId,
                activeOrderCount,
                availableCapacity
            });
        }
    }

    logger.debug(
        {
            inputCount: riders.length,
            eligibleCount: eligibleRiders.length,
            fullCapacityCount: riders.length - missingProfileCount - eligibleRiders.length,
            missingProfileCount,
            defaultMaxActiveOrders
        },
        "Filtered riders by active delivery capacity"
    );

    return eligibleRiders;
}