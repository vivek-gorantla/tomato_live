export const IDEMPOTENCY_HEADER = "idempotency-key";
export const IDEMPOTENCY_REPLAYED_HEADER = "Idempotency-Replayed";
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const MAX_ITEM_QUANTITY = 100;
export const MAX_ORDER_ITEMS = 50;
export const MAX_ORDER_AMOUNT_PAISE = 2_147_483_647; // PostgreSQL INT4 max

export const ORDER_ERROR_CODES = {
    IDEMPOTENCY_KEY_REQUIRED: "IDEMPOTENCY_KEY_REQUIRED",
    INVALID_IDEMPOTENCY_KEY: "INVALID_IDEMPOTENCY_KEY",
    IDEMPOTENCY_KEY_CONFLICT: "IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD",
    IDEMPOTENCY_IN_PROGRESS: "IDEMPOTENCY_REQUEST_IN_PROGRESS",
    RESTAURANT_NOT_FOUND: "RESTAURANT_NOT_FOUND",
    RESTAURANT_INACTIVE: "RESTAURANT_INACTIVE",
    MENU_ITEM_NOT_FOUND: "MENU_ITEM_NOT_FOUND",
    MENU_ITEM_UNAVAILABLE: "MENU_ITEM_UNAVAILABLE",
    INSUFFICIENT_STOCK: "INSUFFICIENT_STOCK",
    ORDER_QUANTITY_LIMIT_EXCEEDED: "ORDER_QUANTITY_LIMIT_EXCEEDED",
    ORDER_AMOUNT_LIMIT_EXCEEDED: "ORDER_AMOUNT_LIMIT_EXCEEDED",
    ORDER_NOT_FOUND: "ORDER_NOT_FOUND",
    ORDER_FORBIDDEN: "ORDER_FORBIDDEN",
    ORDER_STATUS_CONFLICT: "ORDER_STATUS_CONFLICT",
    INVALID_STATUS_TRANSITION: "INVALID_STATUS_TRANSITION",
    PAYMENT_REQUIRED: "PAYMENT_REQUIRED",
    INVALID_RIDER: "INVALID_RIDER",
    RIDER_ASSIGNMENT_NOT_ALLOWED: "RIDER_ASSIGNMENT_NOT_ALLOWED"
} as const;

export const ORDER_DETAIL_SELECT = {
    id: true,
    customerId: true,
    restaurantId: true,
    riderId: true,
    totalAmountPaise: true,
    status: true,
    deliveryAddress: true,
    deliveryLatitude: true,
    deliveryLongitude: true,
    notes: true,
    rejectionReason: true,
    cancellationReason: true,
    createdAt: true,
    updatedAt: true,
    items: {
        orderBy: { menuItemId: "asc" },
        select: {
            id: true,
            menuItemId: true,
            itemName: true,
            quantity: true,
            unitPricePaise: true,
            subtotalPaise: true
        }
    },
    statusHistory: {
        orderBy: { createdAt: "asc" },
        select: {
            id: true,
            previousStatus: true,
            newStatus: true,
            changedBy: true,
            note: true,
            createdAt: true
        }
    }
} as const;

export const ORDER_SUMMARY_SELECT = {
    id: true,
    customerId: true,
    restaurantId: true,
    riderId: true,
    totalAmountPaise: true,
    status: true,
    deliveryAddress: true,
    createdAt: true,
    updatedAt: true,
    restaurant: {
        select: {
            id: true,
            name: true
        }
    },
    _count: {
        select: {
            items: true
        }
    }
} as const;
