import { createHash } from "node:crypto";
import { IdempotencyStatus } from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { AppError } from "../../shared/errors/app-error.js";
import { MAX_ITEM_QUANTITY, ORDER_ERROR_CODES } from "./order.constants.js";
import type {
    CreateOrderResponseBody,
    CreateOrderResult,
    OrderItemInput
} from "./order.types.js";

/**
 * Merges duplicate menuItemIds and sorts lexicographically.
 * Guarantees both canonical request hashing and deadlock-free row locking order.
 */
export function mergeAndSortOrderItems(items: OrderItemInput[]): OrderItemInput[] {
    const merged = new Map<string, number>();

    for (const item of items) {
        const nextQty = (merged.get(item.menuItemId) ?? 0) + item.quantity;
        if (nextQty > MAX_ITEM_QUANTITY) {
            throw new AppError(
                400,
                `Combined quantity for menu item ${item.menuItemId} exceeds maximum of ${MAX_ITEM_QUANTITY}`,
                ORDER_ERROR_CODES.ORDER_QUANTITY_LIMIT_EXCEEDED,
                { menuItemId: item.menuItemId, quantity: nextQty, max: MAX_ITEM_QUANTITY }
            );
        }
        merged.set(item.menuItemId, nextQty);
    }

    return Array.from(merged.entries())
        .map(([menuItemId, quantity]) => ({ menuItemId, quantity }))
        .sort((a, b) =>
            a.menuItemId < b.menuItemId ? -1 : a.menuItemId > b.menuItemId ? 1 : 0
        );
}

export function computeOrderRequestHash(payload: {
    restaurantId: string;
    deliveryAddress: string;
    deliveryLatitude?: number | null;
    deliveryLongitude?: number | null;
    notes: string | null;
    items: OrderItemInput[];
}): string {
    const hasCoords =
        payload.deliveryLatitude !== undefined &&
        payload.deliveryLatitude !== null &&
        payload.deliveryLongitude !== undefined &&
        payload.deliveryLongitude !== null;

    const canonical = JSON.stringify({
        restaurantId: payload.restaurantId,
        deliveryAddress: payload.deliveryAddress,
        ...(hasCoords
            ? {
                  deliveryLatitude: payload.deliveryLatitude,
                  deliveryLongitude: payload.deliveryLongitude
              }
            : {}),
        notes: payload.notes,
        items: payload.items.map((item) => ({
            menuItemId: item.menuItemId,
            quantity: item.quantity
        }))
    });

    return createHash("sha256").update(canonical).digest("hex");
}

export async function findAndResolveIdempotencyRecord(
    customerId: string,
    idempotencyKey: string,
    requestHash: string
): Promise<CreateOrderResult | null> {
    const existing = await prisma.idempotencyRecord.findUnique({
        where: {
            customerId_idempotencyKey: {
                customerId,
                idempotencyKey
            }
        },
        select: {
            requestHash: true,
            status: true,
            statusCode: true,
            responseBody: true
        }
    });

    if (!existing) {
        return null;
    }

    if (existing.requestHash !== requestHash) {
        throw new AppError(
            409,
            "Idempotency-Key was already used with a different request payload",
            ORDER_ERROR_CODES.IDEMPOTENCY_KEY_CONFLICT
        );
    }

    if (
        existing.status === IdempotencyStatus.COMPLETED &&
        existing.statusCode !== null &&
        existing.responseBody !== null
    ) {
        return {
            statusCode: existing.statusCode,
            body: existing.responseBody as unknown as CreateOrderResponseBody,
            replayed: true
        };
    }

    throw new AppError(
        409,
        "A request with this Idempotency-Key is currently being processed. Please retry.",
        ORDER_ERROR_CODES.IDEMPOTENCY_IN_PROGRESS
    );
}
