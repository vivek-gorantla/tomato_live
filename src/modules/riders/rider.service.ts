import { Prisma } from "../../generated/prisma/client.js";
import { OrderStatus, RiderStatus, Role } from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { logger } from "../../config/logger.js";
import { redis } from "../../config/redis.js";
import { AppError } from "../../shared/errors/app-error.js";
import { ingestRiderLocation } from "../tracking/location-ingestion.service.js";
import {
    RIDER_ACTIVE_ORDER_STATUSES,
    RIDER_CAPACITY_CONFIG,
    RIDER_ERROR_CODES,
    RIDER_HEARTBEAT_TTL_SECONDS,
    RIDER_PROFILE_SELECT,
    RIDER_REDIS_KEYS
} from "./rider.constants.js";
import type {
    ChangeRiderStatusInput,
    CreateRiderProfileInput,
    RiderActor,
    RiderCapacityResponse,
    RiderConnectivityStatus,
    RiderEligibilityResponse,
    RiderHeartbeatResponse,
    RiderLocationResponse,
    RiderProfile,
    UpdateRiderLocationInput
} from "./rider.types.js";

function isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function verifyRiderRole(actor: RiderActor): void {
    if (actor.role !== Role.RIDER) {
        logger.warn(
            { userId: actor.id, role: actor.role },
            "Security event: unauthorized rider action attempt"
        );
        throw new AppError(
            403,
            "Only riders can perform this action",
            RIDER_ERROR_CODES.UNAUTHORIZED_RIDER
        );
    }
}

export async function createRiderProfile(
    actor: RiderActor,
    input: CreateRiderProfileInput
): Promise<RiderProfile> {
    verifyRiderRole(actor);

    const existingProfile = await prisma.riderProfile.findUnique({
        where: { userId: actor.id },
        select: { id: true }
    });

    if (existingProfile) {
        throw new AppError(
            409,
            "Rider profile already exists",
            RIDER_ERROR_CODES.RIDER_PROFILE_ALREADY_EXISTS
        );
    }

    try {
        const riderProfile = await prisma.riderProfile.create({
            data: {
                userId: actor.id,
                licenceNumber: input.licenceNumber,
                vehicleModel: input.vehicleModel,
                vehicleRegistration: input.vehicleRegistration ?? null,
                status: RiderStatus.OFFLINE
            },
            select: RIDER_PROFILE_SELECT
        });

        logger.info(
            { riderProfileId: riderProfile.id, userId: actor.id },
            "Rider profile created"
        );

        return riderProfile;
    } catch (error) {
        if (isUniqueConstraintError(error)) {
            throw new AppError(
                409,
                "Rider profile conflicts with existing data",
                RIDER_ERROR_CODES.RIDER_PROFILE_CONFLICT
            );
        }
        throw error;
    }
}

async function refreshRiderHeartbeatKey(riderId: string): Promise<void> {
    await redis.set(
        RIDER_REDIS_KEYS.heartbeat(riderId),
        Date.now().toString(),
        "EX",
        RIDER_HEARTBEAT_TTL_SECONDS
    );
}

async function initRiderHeartbeatBestEffort(riderId: string): Promise<void> {
    try {
        await refreshRiderHeartbeatKey(riderId);
    } catch (error) {
        logger.warn(
            { err: error, riderProfileId: riderId },
            "Failed to initialize rider heartbeat key in Redis"
        );
    }
}

async function clearRiderHeartbeatKey(riderId: string): Promise<void> {
    try {
        await redis.del(RIDER_REDIS_KEYS.heartbeat(riderId));
    } catch (error) {
        logger.warn(
            { err: error, riderProfileId: riderId },
            "Failed to clear rider heartbeat key in Redis"
        );
    }
}

export async function isRiderHeartbeatActive(riderId: string): Promise<boolean> {
    const exists = await redis.exists(RIDER_REDIS_KEYS.heartbeat(riderId));
    return exists === 1;
}

export async function getRiderConnectivityStatus(
    riderId: string
): Promise<RiderConnectivityStatus> {
    const isActive = await isRiderHeartbeatActive(riderId);
    return isActive ? "ACTIVE" : "STALE";
}

export async function recordRiderHeartbeat(
    actor: RiderActor
): Promise<RiderHeartbeatResponse> {
    verifyRiderRole(actor);

    const rider = await prisma.riderProfile.findUnique({
        where: { userId: actor.id },
        select: {
            id: true,
            status: true
        }
    });

    if (!rider) {
        throw new AppError(
            404,
            "Rider profile not found",
            RIDER_ERROR_CODES.RIDER_PROFILE_NOT_FOUND
        );
    }

    if (rider.status === RiderStatus.OFFLINE) {
        throw new AppError(
            409,
            "You must be online to send a heartbeat",
            RIDER_ERROR_CODES.RIDER_NOT_ONLINE
        );
    }

    await refreshRiderHeartbeatKey(rider.id);

    logger.debug(
        {
            riderProfileId: rider.id,
            userId: actor.id,
            status: rider.status
        },
        "Rider heartbeat recorded"
    );

    return {
        status: "ACTIVE",
        expiresIn: RIDER_HEARTBEAT_TTL_SECONDS
    };
}

export async function updateRiderAvailability(
    actor: RiderActor,
    input: ChangeRiderStatusInput
): Promise<{ status: RiderStatus }> {
    verifyRiderRole(actor);

    const riderProfile = await prisma.riderProfile.findUnique({
        where: { userId: actor.id },
        select: {
            id: true,
            status: true
        }
    });

    if (!riderProfile) {
        throw new AppError(
            404,
            "Rider profile not found",
            RIDER_ERROR_CODES.RIDER_PROFILE_NOT_FOUND
        );
    }

    if (riderProfile.status === RiderStatus.ON_DELIVERY) {
        throw new AppError(
            409,
            "Cannot change availability while on delivery",
            RIDER_ERROR_CODES.RIDER_ALREADY_ON_DELIVERY
        );
    }

    if (riderProfile.status === input.status) {
        return {
            status: riderProfile.status
        };
    }

    const updateResult = await prisma.riderProfile.updateMany({
        where: {
            userId: actor.id,
            status: riderProfile.status
        },
        data: {
            status: input.status
        }
    });

    if (updateResult.count === 0) {
        throw new AppError(
            409,
            "Rider availability changed concurrently",
            RIDER_ERROR_CODES.RIDER_STATUS_UPDATE_CONFLICT
        );
    }

    if (input.status === RiderStatus.AVAILABLE) {
        await initRiderHeartbeatBestEffort(riderProfile.id);
    } else if (input.status === RiderStatus.OFFLINE) {
        await clearRiderHeartbeatKey(riderProfile.id);
    }

    logger.info(
        {
            riderProfileId: riderProfile.id,
            userId: actor.id,
            previousStatus: riderProfile.status,
            newStatus: input.status
        },
        "Rider availability updated"
    );

    return {
        status: input.status
    };
}

export async function updateRiderLocation(
    actor: RiderActor,
    input: UpdateRiderLocationInput
): Promise<RiderLocationResponse> {
    verifyRiderRole(actor);

    const rider = await prisma.riderProfile.findUnique({
        where: { userId: actor.id },
        select: {
            id: true,
            status: true
        }
    });

    if (!rider) {
        throw new AppError(
            404,
            "Rider profile not found",
            RIDER_ERROR_CODES.RIDER_PROFILE_NOT_FOUND
        );
    }

    if (rider.status === RiderStatus.OFFLINE) {
        throw new AppError(
            409,
            "You must be online to update your location",
            RIDER_ERROR_CODES.RIDER_NOT_ONLINE
        );
    }

    const result = await ingestRiderLocation(rider.id, input);

    logger.debug(
        {
            riderProfileId: rider.id,
            userId: actor.id,
            status: rider.status,
            ignored: result.ignored,
            activeOrderCount: result.activeOrderCount
        },
        "Rider location updated"
    );

    return result;
}

async function countActiveDeliveries(riderUserId: string): Promise<number> {
    return prisma.order.count({
        where: {
            riderId: riderUserId,
            status: {
                in: [...RIDER_ACTIVE_ORDER_STATUSES] as OrderStatus[]
            }
        }
    });
}

function computeAvailableCapacity(
    activeDeliveries: number,
    maxCapacity: number = RIDER_CAPACITY_CONFIG.MAX_CONCURRENT_DELIVERIES
): number {
    return Math.max(0, maxCapacity - activeDeliveries);
}

export async function getRiderCapacity(
    actor: RiderActor
): Promise<RiderCapacityResponse> {
    verifyRiderRole(actor);

    const rider = await prisma.riderProfile.findUnique({
        where: { userId: actor.id },
        select: { id: true, capacity: true }
    });

    if (!rider) {
        throw new AppError(
            404,
            "Rider profile not found",
            RIDER_ERROR_CODES.RIDER_PROFILE_NOT_FOUND
        );
    }

    const activeDeliveries = await countActiveDeliveries(actor.id);
    const maxCapacity = rider.capacity ?? RIDER_CAPACITY_CONFIG.MAX_CONCURRENT_DELIVERIES;
    const availableCapacity = computeAvailableCapacity(activeDeliveries, maxCapacity);

    return {
        riderId: rider.id,
        maxCapacity,
        activeDeliveries,
        availableCapacity,
        canAcceptDelivery: availableCapacity > 0
    };
}

export async function isRiderEligibleForDelivery(
    riderUserId: string
): Promise<RiderEligibilityResponse> {
    const rider = await prisma.riderProfile.findUnique({
        where: { userId: riderUserId },
        select: {
            id: true,
            status: true,
            capacity: true
        }
    });

    if (!rider) {
        return {
            eligible: false,
            reason: "RIDER_PROFILE_NOT_FOUND",
            availableCapacity: 0
        };
    }

    if (rider.status === RiderStatus.OFFLINE) {
        return {
            eligible: false,
            reason: "RIDER_OFFLINE",
            availableCapacity: 0
        };
    }

    const isActive = await isRiderHeartbeatActive(rider.id);

    if (!isActive) {
        return {
            eligible: false,
            reason: "RIDER_INACTIVE",
            availableCapacity: 0
        };
    }

    const activeDeliveries = await countActiveDeliveries(riderUserId);
    const maxCapacity = rider.capacity ?? RIDER_CAPACITY_CONFIG.MAX_CONCURRENT_DELIVERIES;
    const availableCapacity = computeAvailableCapacity(activeDeliveries, maxCapacity);

    if (availableCapacity === 0) {
        return {
            eligible: false,
            reason: "RIDER_CAPACITY_FULL",
            availableCapacity: 0
        };
    }

    return {
        eligible: true,
        availableCapacity
    };
}