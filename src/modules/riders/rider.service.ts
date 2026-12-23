import { Prisma } from "../../generated/prisma/client.js";
import { RiderStatus, Role } from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { logger } from "../../config/logger.js";
import { redis } from "../../config/redis.js";
import { AppError } from "../../shared/errors/app-error.js";
import { RIDER_ERROR_CODES, RIDER_PROFILE_SELECT, RIDER_REDIS_KEYS } from "./rider.constants.js";
import type {
    ChangeRiderStatusInput,
    CreateRiderProfileInput,
    RiderActor,
    RiderProfile,
    UpdateRiderLocationInput,
    RiderLocationResponse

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

    const updatedAt = new Date();

    await redis.geoadd(
        RIDER_REDIS_KEYS.LOCATIONS,
        input.longitude,
        input.latitude,
        rider.id
    );

    logger.debug(
        {
            riderProfileId: rider.id,
            userId: actor.id,
            status: rider.status
        },
        "Rider location updated"
    );

    return {
        riderId: rider.id,
        latitude: input.latitude,
        longitude: input.longitude,
        updatedAt: updatedAt.toISOString()
    };
}