import { Role } from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { redis } from "../../config/redis.js";
import { logger } from "../../config/logger.js";
import { AppError } from "../../shared/errors/app-error.js";
import {
    PUBLIC_RESTAURANT_SELECT,
    RESTAURANT_ERROR_CODES,
    RESTAURANT_REDIS_KEYS
} from "./restaurant.constants.js";
import type {
    CreateRestaurantInput,
    ListRestaurantsQuery,
    PaginatedRestaurants,
    PublicRestaurant,
    RestaurantActor,
    UpdateRestaurantInput
} from "./restaurant.types.js";

export async function invalidateRestaurantMenuCache(restaurantId: string): Promise<void> {
    try {
        await redis.del(RESTAURANT_REDIS_KEYS.restaurantMenu(restaurantId));
    } catch (error) {
        logger.warn(
            { err: error, restaurantId },
            "Failed to invalidate restaurant menu cache in Redis"
        );
    }
}

export async function assertRestaurantOwnership(
    restaurantId: string,
    actor: RestaurantActor
): Promise<PublicRestaurant> {
    const restaurant = await prisma.restaurant.findUnique({
        where: { id: restaurantId },
        select: PUBLIC_RESTAURANT_SELECT
    });

    if (!restaurant) {
        throw new AppError(
            404,
            "Restaurant not found",
            RESTAURANT_ERROR_CODES.RESTAURANT_NOT_FOUND
        );
    }

    if (actor.role !== Role.ADMIN && restaurant.ownerId !== actor.id) {
        logger.warn(
            { userId: actor.id, role: actor.role, restaurantId, ownerId: restaurant.ownerId },
            "Security event: unauthorized restaurant management attempt"
        );
        throw new AppError(
            403,
            "You do not have permission to manage this restaurant",
            RESTAURANT_ERROR_CODES.RESTAURANT_FORBIDDEN
        );
    }

    return restaurant;
}

export async function listActiveRestaurants(
    query: ListRestaurantsQuery
): Promise<PaginatedRestaurants> {
    const where = {
        isActive: true,
        ...(query.search
            ? {
                OR: [
                    { name: { contains: query.search, mode: "insensitive" as const } },
                    { address: { contains: query.search, mode: "insensitive" as const } }
                ]
            }
            : {})
    };

    const skip = (query.page - 1) * query.limit;

    const [items, total] = await Promise.all([
        prisma.restaurant.findMany({
            where,
            select: PUBLIC_RESTAURANT_SELECT,
            orderBy: [{ createdAt: "desc" }, { id: "asc" }],
            skip,
            take: query.limit
        }),
        prisma.restaurant.count({ where })
    ]);

    return {
        items,
        pagination: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages: Math.ceil(total / query.limit)
        }
    };
}

export async function getRestaurantById(restaurantId: string): Promise<PublicRestaurant> {
    const restaurant = await prisma.restaurant.findUnique({
        where: { id: restaurantId },
        select: PUBLIC_RESTAURANT_SELECT
    });

    if (!restaurant) {
        throw new AppError(
            404,
            "Restaurant not found",
            RESTAURANT_ERROR_CODES.RESTAURANT_NOT_FOUND
        );
    }

    return restaurant;
}

export async function createRestaurant(
    input: CreateRestaurantInput,
    actor: RestaurantActor
): Promise<PublicRestaurant> {
    let ownerId = actor.id;

    if (actor.role === Role.ADMIN && input.ownerId) {
        const targetOwner = await prisma.user.findUnique({
            where: { id: input.ownerId },
            select: { id: true, role: true }
        });

        if (
            !targetOwner ||
            (targetOwner.role !== Role.RESTAURANT && targetOwner.role !== Role.ADMIN)
        ) {
            throw new AppError(
                400,
                "Specified owner must be an existing RESTAURANT or ADMIN user",
                RESTAURANT_ERROR_CODES.INVALID_OWNER
            );
        }

        ownerId = targetOwner.id;
    }

    const restaurant = await prisma.restaurant.create({
        data: {
            ownerId,
            name: input.name,
            description: input.description ?? null,
            address: input.address,
            latitude: input.latitude ?? null,
            longitude: input.longitude ?? null,
            phone: input.phone ?? null,
            isActive: input.isActive ?? true
        },
        select: PUBLIC_RESTAURANT_SELECT
    });

    logger.info({ restaurantId: restaurant.id, ownerId }, "Restaurant created");
    return restaurant;
}

export async function updateRestaurant(
    restaurantId: string,
    input: UpdateRestaurantInput,
    actor: RestaurantActor
): Promise<PublicRestaurant> {
    await assertRestaurantOwnership(restaurantId, actor);

    const updated = await prisma.restaurant.update({
        where: { id: restaurantId },
        data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.address !== undefined ? { address: input.address } : {}),
            ...(input.latitude !== undefined ? { latitude: input.latitude } : {}),
            ...(input.longitude !== undefined ? { longitude: input.longitude } : {}),
            ...(input.phone !== undefined ? { phone: input.phone } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {})
        },
        select: PUBLIC_RESTAURANT_SELECT
    });

    await invalidateRestaurantMenuCache(restaurantId);

    logger.info({ restaurantId, actorId: actor.id }, "Restaurant updated");
    return updated;
}
