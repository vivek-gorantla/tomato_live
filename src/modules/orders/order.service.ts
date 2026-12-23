import { Prisma } from "../../generated/prisma/client.js";
import { IdempotencyStatus, OrderStatus } from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { logger } from "../../config/logger.js";
import { AppError } from "../../shared/errors/app-error.js";
import { invalidateRestaurantMenuCache } from "../restaurants/restaurant.service.js";
import {
    IDEMPOTENCY_TTL_MS,
    ORDER_DETAIL_SELECT,
    ORDER_ERROR_CODES
} from "./order.constants.js";
import {
    computeOrderRequestHash,
    findAndResolveIdempotencyRecord,
    mergeAndSortOrderItems
} from "./idempotency.service.js";
import type {
    CreateOrderInput,
    CreateOrderResponseBody,
    CreateOrderResult
} from "./order.types.js";

interface DecrementedMenuItemRow {
    id: string;
    name: string;
    pricePaise: number;
    stockQuantity: number | null;
}

function isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function createOrder(
    customerId: string,
    idempotencyKey: string,
    input: CreateOrderInput
): Promise<CreateOrderResult> {
    const normalizedNotes = input.notes ?? null;
    const sortedItems = mergeAndSortOrderItems(input.items);
    const requestHash = computeOrderRequestHash({
        restaurantId: input.restaurantId,
        deliveryAddress: input.deliveryAddress,
        notes: normalizedNotes,
        items: sortedItems
    });

    // Fast path for sequential retries before opening a write transaction.
    const existingResult = await findAndResolveIdempotencyRecord(
        customerId,
        idempotencyKey,
        requestHash
    );
    if (existingResult) {
        logger.info({ customerId, idempotencyKey }, "Replayed idempotent order creation");
        return existingResult;
    }

    let decrementedFiniteStock = false;

    try {
        const result = await prisma.$transaction(async (tx) => {
            // 1. Claim the idempotency key inside the same transaction as order creation.
            //    Concurrent duplicates block on PostgreSQL's unique index until this tx finishes.
            const idempotencyRecord = await tx.idempotencyRecord.create({
                data: {
                    customerId,
                    idempotencyKey,
                    requestHash,
                    status: IdempotencyStatus.PROCESSING,
                    expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS)
                },
                select: { id: true }
            });

            // 2. Verify the target restaurant exists and is active.
            const restaurant = await tx.restaurant.findUnique({
                where: { id: input.restaurantId },
                select: { id: true, isActive: true }
            });

            if (!restaurant) {
                throw new AppError(
                    404,
                    "Restaurant not found",
                    ORDER_ERROR_CODES.RESTAURANT_NOT_FOUND
                );
            }

            if (!restaurant.isActive) {
                throw new AppError(
                    409,
                    "Restaurant is currently not accepting orders",
                    ORDER_ERROR_CODES.RESTAURANT_INACTIVE
                );
            }

            // 3. Fetch requested items strictly from PostgreSQL (never trust client prices).
            const requestedIds = sortedItems.map((item) => item.menuItemId);
            const dbItems = await tx.menuItem.findMany({
                where: {
                    id: { in: requestedIds },
                    category: {
                        restaurantId: input.restaurantId,
                        isActive: true
                    }
                },
                select: {
                    id: true,
                    name: true,
                    isAvailable: true,
                    stockQuantity: true
                }
            });

            const dbItemMap = new Map(dbItems.map((item) => [item.id, item]));
            const missingIds = requestedIds.filter((id) => !dbItemMap.has(id));
            if (missingIds.length > 0) {
                throw new AppError(
                    404,
                    "One or more menu items were not found for this restaurant",
                    ORDER_ERROR_CODES.MENU_ITEM_NOT_FOUND,
                    { missingMenuItemIds: missingIds }
                );
            }

            // 4. Atomically validate availability & decrement finite stock in sorted UUID order
            //    to prevent both overselling and deadlocks under concurrent orders.
            const orderItemSnapshots: Array<{
                menuItemId: string;
                itemName: string;
                quantity: number;
                unitPricePaise: number;
                subtotalPaise: number;
            }> = [];

            let totalAmountPaise = 0;

            for (const item of sortedItems) {
                const meta = dbItemMap.get(item.menuItemId)!;

                if (!meta.isAvailable) {
                    throw new AppError(
                        409,
                        `Menu item "${meta.name}" is currently unavailable`,
                        ORDER_ERROR_CODES.MENU_ITEM_UNAVAILABLE,
                        { menuItemId: meta.id }
                    );
                }

                const updatedRows = await tx.$queryRaw<DecrementedMenuItemRow[]>`
                    UPDATE "menu_items"
                    SET "stockQuantity" = CASE
                        WHEN "stockQuantity" IS NULL THEN NULL
                        ELSE "stockQuantity" - ${item.quantity}::integer
                    END,
                    "updatedAt" = NOW()
                    WHERE "id" = ${item.menuItemId}::uuid
                      AND "isAvailable" = true
                      AND ("stockQuantity" IS NULL OR "stockQuantity" >= ${item.quantity}::integer)
                    RETURNING "id", "name", "pricePaise", "stockQuantity"
                `;

                if (updatedRows.length !== 1) {
                    const current = await tx.menuItem.findUnique({
                        where: { id: item.menuItemId },
                        select: { isAvailable: true, name: true, stockQuantity: true }
                    });

                    if (!current || !current.isAvailable) {
                        throw new AppError(
                            409,
                            `Menu item "${current?.name ?? meta.name}" is currently unavailable`,
                            ORDER_ERROR_CODES.MENU_ITEM_UNAVAILABLE,
                            { menuItemId: item.menuItemId }
                        );
                    }

                    throw new AppError(
                        409,
                        `Insufficient stock for "${current.name}"`,
                        ORDER_ERROR_CODES.INSUFFICIENT_STOCK,
                        {
                            menuItemId: item.menuItemId,
                            requested: item.quantity,
                            available: current.stockQuantity
                        }
                    );
                }

                const lockedItem = updatedRows[0];
                if (lockedItem.stockQuantity !== null) {
                    decrementedFiniteStock = true;
                }

                const unitPricePaise = lockedItem.pricePaise;
                const subtotalPaise = unitPricePaise * item.quantity;
                totalAmountPaise += subtotalPaise;

                orderItemSnapshots.push({
                    menuItemId: lockedItem.id,
                    itemName: lockedItem.name,
                    quantity: item.quantity,
                    unitPricePaise,
                    subtotalPaise
                });
            }

            // 5. Create Order, OrderItem snapshots, and initial OrderStatusHistory atomically.
            const order = await tx.order.create({
                data: {
                    customerId,
                    restaurantId: input.restaurantId,
                    totalAmountPaise,
                    status: OrderStatus.PLACED,
                    deliveryAddress: input.deliveryAddress,
                    notes: normalizedNotes,
                    items: {
                        create: orderItemSnapshots
                    },
                    statusHistory: {
                        create: {
                            previousStatus: null,
                            newStatus: OrderStatus.PLACED,
                            changedBy: customerId,
                            note: "Order placed"
                        }
                    }
                },
                select: ORDER_DETAIL_SELECT
            });

            const responseBody: CreateOrderResponseBody = {
                success: true,
                data: { order }
            };

            const serializedBody = JSON.parse(
                JSON.stringify(responseBody)
            ) as Prisma.InputJsonValue;

            // 6. Mark idempotency record COMPLETED with the exact serialized HTTP response.
            await tx.idempotencyRecord.update({
                where: { id: idempotencyRecord.id },
                data: {
                    status: IdempotencyStatus.COMPLETED,
                    orderId: order.id,
                    statusCode: 201,
                    responseBody: serializedBody
                }
            });

            return {
                statusCode: 201,
                body: serializedBody as unknown as CreateOrderResponseBody,
                replayed: false
            };
        });

        // Best-effort cache invalidation so menu views reflect decremented stock quantities.
        if (decrementedFiniteStock) {
            await invalidateRestaurantMenuCache(input.restaurantId);
        }

        logger.info(
            {
                orderId: result.body.data.order.id,
                customerId,
                restaurantId: input.restaurantId,
                totalAmountPaise: result.body.data.order.totalAmountPaise
            },
            "Order created"
        );

        return result;
    } catch (error) {
        if (isUniqueConstraintError(error)) {
            const resolved = await findAndResolveIdempotencyRecord(
                customerId,
                idempotencyKey,
                requestHash
            );
            if (resolved) {
                logger.info(
                    { customerId, idempotencyKey },
                    "Replayed concurrent idempotent order creation"
                );
                return resolved;
            }
        }
        throw error;
    }
}
