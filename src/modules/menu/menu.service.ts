import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../config/database.js";
import { redis } from "../../config/redis.js";
import { logger } from "../../config/logger.js";
import { AppError } from "../../shared/errors/app-error.js";
import {
    RESTAURANT_ERROR_CODES,
    RESTAURANT_REDIS_KEYS
} from "../restaurants/restaurant.constants.js";
import {
    assertRestaurantOwnership,
    invalidateRestaurantMenuCache
} from "../restaurants/restaurant.service.js";
import type { RestaurantActor } from "../restaurants/restaurant.types.js";
import {
    MENU_CACHE_TTL_SECONDS,
    MENU_ERROR_CODES,
    PUBLIC_CATEGORY_SELECT,
    PUBLIC_MENU_ITEM_SELECT
} from "./menu.constants.js";
import type {
    CreateCategoryInput,
    CreateMenuItemInput,
    PublicMenuCategory,
    PublicMenuItem,
    RestaurantMenuResponse,
    UpdateCategoryInput,
    UpdateMenuItemInput
} from "./menu.types.js";

function isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function getRestaurantMenu(
    restaurantId: string
): Promise<RestaurantMenuResponse> {
    const cacheKey = RESTAURANT_REDIS_KEYS.restaurantMenu(restaurantId);

    // Redis is strictly a read-through cache here; never fail the request if Redis errors.
    try {
        const cached = await redis.get(cacheKey);
        if (cached) {
            return JSON.parse(cached) as RestaurantMenuResponse;
        }
    } catch (error) {
        logger.warn({ err: error, restaurantId }, "Menu cache read failed; falling back to DB");
    }

    const restaurant = await prisma.restaurant.findUnique({
        where: { id: restaurantId },
        select: {
            id: true,
            name: true,
            isActive: true,
            menuCategories: {
                where: { isActive: true },
                orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
                select: {
                    id: true,
                    name: true,
                    description: true,
                    sortOrder: true,
                    items: {
                        where: { isAvailable: true },
                        orderBy: [{ name: "asc" }],
                        select: {
                            id: true,
                            name: true,
                            description: true,
                            pricePaise: true,
                            stockQuantity: true,
                            isAvailable: true
                        }
                    }
                }
            }
        }
    });

    if (!restaurant) {
        throw new AppError(
            404,
            "Restaurant not found",
            RESTAURANT_ERROR_CODES.RESTAURANT_NOT_FOUND
        );
    }

    if (!restaurant.isActive) {
        throw new AppError(
            404,
            "Restaurant is currently inactive",
            RESTAURANT_ERROR_CODES.RESTAURANT_INACTIVE
        );
    }

    const payload: RestaurantMenuResponse = {
        restaurant: {
            id: restaurant.id,
            name: restaurant.name,
            isActive: restaurant.isActive
        },
        categories: restaurant.menuCategories
    };

    try {
        await redis.set(cacheKey, JSON.stringify(payload), "EX", MENU_CACHE_TTL_SECONDS);
    } catch (error) {
        logger.warn({ err: error, restaurantId }, "Menu cache write failed");
    }

    return payload;
}

export async function createMenuCategory(
    restaurantId: string,
    input: CreateCategoryInput,
    actor: RestaurantActor
): Promise<PublicMenuCategory> {
    await assertRestaurantOwnership(restaurantId, actor);

    try {
        const category = await prisma.menuCategory.create({
            data: {
                restaurantId,
                name: input.name,
                description: input.description ?? null,
                sortOrder: input.sortOrder ?? 0,
                isActive: input.isActive ?? true
            },
            select: PUBLIC_CATEGORY_SELECT
        });

        await invalidateRestaurantMenuCache(restaurantId);
        return category;
    } catch (error) {
        if (isUniqueConstraintError(error)) {
            throw new AppError(
                409,
                "A category with this name already exists for this restaurant",
                MENU_ERROR_CODES.CATEGORY_ALREADY_EXISTS
            );
        }
        throw error;
    }
}

export async function updateMenuCategory(
    restaurantId: string,
    categoryId: string,
    input: UpdateCategoryInput,
    actor: RestaurantActor
): Promise<PublicMenuCategory> {
    await assertRestaurantOwnership(restaurantId, actor);

    const existing = await prisma.menuCategory.findFirst({
        where: { id: categoryId, restaurantId },
        select: { id: true }
    });

    if (!existing) {
        throw new AppError(
            404,
            "Menu category not found for this restaurant",
            MENU_ERROR_CODES.CATEGORY_NOT_FOUND
        );
    }

    try {
        const updated = await prisma.menuCategory.update({
            where: { id: categoryId },
            data: {
                ...(input.name !== undefined ? { name: input.name } : {}),
                ...(input.description !== undefined ? { description: input.description } : {}),
                ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
                ...(input.isActive !== undefined ? { isActive: input.isActive } : {})
            },
            select: PUBLIC_CATEGORY_SELECT
        });

        await invalidateRestaurantMenuCache(restaurantId);
        return updated;
    } catch (error) {
        if (isUniqueConstraintError(error)) {
            throw new AppError(
                409,
                "A category with this name already exists for this restaurant",
                MENU_ERROR_CODES.CATEGORY_ALREADY_EXISTS
            );
        }
        throw error;
    }
}

export async function createMenuItem(
    restaurantId: string,
    input: CreateMenuItemInput,
    actor: RestaurantActor
): Promise<PublicMenuItem> {
    await assertRestaurantOwnership(restaurantId, actor);

    const category = await prisma.menuCategory.findFirst({
        where: { id: input.categoryId, restaurantId },
        select: { id: true }
    });

    if (!category) {
        throw new AppError(
            404,
            "Menu category not found for this restaurant",
            MENU_ERROR_CODES.CATEGORY_NOT_FOUND
        );
    }

    const item = await prisma.menuItem.create({
        data: {
            categoryId: input.categoryId,
            name: input.name,
            description: input.description ?? null,
            pricePaise: input.pricePaise,
            stockQuantity: input.stockQuantity ?? null,
            isAvailable: input.isAvailable ?? true
        },
        select: PUBLIC_MENU_ITEM_SELECT
    });

    await invalidateRestaurantMenuCache(restaurantId);
    return item;
}

export async function updateMenuItem(
    restaurantId: string,
    itemId: string,
    input: UpdateMenuItemInput,
    actor: RestaurantActor
): Promise<PublicMenuItem> {
    await assertRestaurantOwnership(restaurantId, actor);

    const existing = await prisma.menuItem.findFirst({
        where: {
            id: itemId,
            category: { restaurantId }
        },
        select: { id: true }
    });

    if (!existing) {
        throw new AppError(
            404,
            "Menu item not found for this restaurant",
            MENU_ERROR_CODES.MENU_ITEM_NOT_FOUND
        );
    }

    if (input.categoryId !== undefined) {
        const targetCategory = await prisma.menuCategory.findFirst({
            where: { id: input.categoryId, restaurantId },
            select: { id: true }
        });

        if (!targetCategory) {
            throw new AppError(
                404,
                "Target menu category not found for this restaurant",
                MENU_ERROR_CODES.CATEGORY_NOT_FOUND
            );
        }
    }

    const updated = await prisma.menuItem.update({
        where: { id: itemId },
        data: {
            ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.pricePaise !== undefined ? { pricePaise: input.pricePaise } : {}),
            ...(input.stockQuantity !== undefined ? { stockQuantity: input.stockQuantity } : {}),
            ...(input.isAvailable !== undefined ? { isAvailable: input.isAvailable } : {})
        },
        select: PUBLIC_MENU_ITEM_SELECT
    });

    await invalidateRestaurantMenuCache(restaurantId);
    return updated;
}
