import { OrderStatus, Role } from "../../generated/prisma/enums.js";
import { AppError } from "../../shared/errors/app-error.js";
import { ORDER_ERROR_CODES } from "./order.constants.js";

export interface OrderActor {
    id: string;
    role: Role;
}

export interface OrderTransitionContext {
    id: string;
    status: OrderStatus;
    customerId: string;
    restaurantOwnerId: string;
    riderId: string | null;
}

type OwnershipScope = "CUSTOMER" | "RESTAURANT_OWNER" | "ASSIGNED_RIDER";

interface TransitionRule {
    allowedRoles: readonly Role[];
    ownershipScopes: readonly OwnershipScope[];
}

export const TERMINAL_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
    OrderStatus.DELIVERED,
    OrderStatus.CANCELLED,
    OrderStatus.REJECTED
]);

export const RESTOCKING_TARGET_STATUSES: ReadonlySet<OrderStatus> = new Set([
    OrderStatus.CANCELLED,
    OrderStatus.REJECTED
]);

/**
 * Declarative state transition table.
 * ADMIN bypasses ownership checks but must still follow valid state transitions.
 */
const ALLOWED_TRANSITIONS: Readonly<
    Record<OrderStatus, Partial<Record<OrderStatus, TransitionRule>>>
> = {
    [OrderStatus.PLACED]: {
        [OrderStatus.CONFIRMED]: {
            allowedRoles: [Role.RESTAURANT, Role.ADMIN],
            ownershipScopes: ["RESTAURANT_OWNER"]
        },
        [OrderStatus.REJECTED]: {
            allowedRoles: [Role.RESTAURANT, Role.ADMIN],
            ownershipScopes: ["RESTAURANT_OWNER"]
        },
        [OrderStatus.CANCELLED]: {
            allowedRoles: [Role.CUSTOMER, Role.ADMIN],
            ownershipScopes: ["CUSTOMER"]
        }
    },
    [OrderStatus.CONFIRMED]: {
        [OrderStatus.PREPARING]: {
            allowedRoles: [Role.RESTAURANT, Role.ADMIN],
            ownershipScopes: ["RESTAURANT_OWNER"]
        },
        [OrderStatus.READY_FOR_PICKUP]: {
            allowedRoles: [Role.RESTAURANT, Role.ADMIN],
            ownershipScopes: ["RESTAURANT_OWNER"]
        },
        [OrderStatus.CANCELLED]: {
            allowedRoles: [Role.CUSTOMER, Role.RESTAURANT, Role.ADMIN],
            ownershipScopes: ["CUSTOMER", "RESTAURANT_OWNER"]
        }
    },
    [OrderStatus.PREPARING]: {
        [OrderStatus.READY_FOR_PICKUP]: {
            allowedRoles: [Role.RESTAURANT, Role.ADMIN],
            ownershipScopes: ["RESTAURANT_OWNER"]
        }
    },
    [OrderStatus.READY_FOR_PICKUP]: {
        [OrderStatus.OUT_FOR_DELIVERY]: {
            allowedRoles: [Role.RIDER, Role.ADMIN],
            ownershipScopes: ["ASSIGNED_RIDER"]
        }
    },
    [OrderStatus.OUT_FOR_DELIVERY]: {
        [OrderStatus.DELIVERED]: {
            allowedRoles: [Role.RIDER, Role.ADMIN],
            ownershipScopes: ["ASSIGNED_RIDER"]
        }
    },
    [OrderStatus.DELIVERED]: {},
    [OrderStatus.CANCELLED]: {},
    [OrderStatus.REJECTED]: {}
};

function actorMatchesOwnership(
    order: OrderTransitionContext,
    actor: OrderActor,
    scopes: readonly OwnershipScope[]
): boolean {
    if (actor.role === Role.ADMIN) {
        return true;
    }

    for (const scope of scopes) {
        if (scope === "CUSTOMER" && actor.role === Role.CUSTOMER && order.customerId === actor.id) {
            return true;
        }
        if (
            scope === "RESTAURANT_OWNER" &&
            actor.role === Role.RESTAURANT &&
            order.restaurantOwnerId === actor.id
        ) {
            return true;
        }
        if (
            scope === "ASSIGNED_RIDER" &&
            actor.role === Role.RIDER &&
            order.riderId !== null &&
            order.riderId === actor.id
        ) {
            return true;
        }
    }

    return false;
}

export function getTransitionRule(
    from: OrderStatus,
    to: OrderStatus
): TransitionRule | null {
    return ALLOWED_TRANSITIONS[from]?.[to] ?? null;
}

export function assertOrderTransitionAllowed(
    order: OrderTransitionContext,
    targetStatus: OrderStatus,
    actor: OrderActor
): void {
    const rule = getTransitionRule(order.status, targetStatus);

    if (!rule) {
        throw new AppError(
            409,
            `Invalid order status transition from ${order.status} to ${targetStatus}`,
            ORDER_ERROR_CODES.INVALID_STATUS_TRANSITION,
            {
                orderId: order.id,
                currentStatus: order.status,
                targetStatus
            }
        );
    }

    if (!rule.allowedRoles.includes(actor.role)) {
        throw new AppError(
            403,
            `Role ${actor.role} is not allowed to transition order from ${order.status} to ${targetStatus}`,
            ORDER_ERROR_CODES.ORDER_FORBIDDEN
        );
    }

    if (!actorMatchesOwnership(order, actor, rule.ownershipScopes)) {
        throw new AppError(
            403,
            "You do not have permission to update this order",
            ORDER_ERROR_CODES.ORDER_FORBIDDEN
        );
    }
}
