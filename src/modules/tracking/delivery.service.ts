import { Prisma } from "../../generated/prisma/client.js";
import {
    DeliveryStatus,
    OrderStatus,
    OutboxStatus,
    RiderStatus,
    Role
} from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { redis } from "../../config/redis.js";
import { logger } from "../../config/logger.js";
import { AppError } from "../../shared/errors/app-error.js";
import { ORDER_ERROR_CODES } from "../orders/order.constants.js";
import { RIDER_ACTIVE_ORDER_STATUSES } from "../riders/rider.constants.js";
import {
    ACTIVE_DELIVERY_STATUSES,
    DELIVERY_SELECT,
    SSE_EVENT_TYPES,
    TRACKING_CONFIG,
    TRACKING_ERROR_CODES,
    TRACKING_EVENTS,
    TRACKING_REDIS_KEYS
} from "./tracking.constants.js";
import { publishTrackingEvent } from "./sse/sse-hub.service.js";
import {
    authorizeOrderTrackingAccess,
    buildTrackingSnapshot
} from "./tracking.service.js";
import type {
    DeliveryActionInput,
    DeliveryActionResult,
    DeliveryRecord,
    TrackingActor
} from "./tracking.types.js";

/**
 * Adds/removes active orderIds on Redis Set `tracking:rider:active-orders:{riderProfileId}`
 * so GPS pings can fan out without querying PostgreSQL on every tick.
 */
export async function addActiveOrderToRiderCache(
    riderProfileId: string,
    orderId: string
): Promise<void> {
    try {
        const key = TRACKING_REDIS_KEYS.riderActiveOrders(riderProfileId);
        const pipeline = redis.pipeline();
        pipeline.sadd(key, orderId);
        pipeline.expire(key, TRACKING_CONFIG.ACTIVE_ORDERS_TTL_SECONDS);
        await pipeline.exec();
    } catch (error) {
        logger.warn(
            { err: error, riderProfileId, orderId },
            "Failed to add active order to rider tracking Redis set"
        );
    }
}

export async function removeActiveOrderFromRiderCache(
    riderProfileId: string,
    orderId: string
): Promise<void> {
    try {
        await redis.srem(TRACKING_REDIS_KEYS.riderActiveOrders(riderProfileId), orderId);
    } catch (error) {
        logger.warn(
            { err: error, riderProfileId, orderId },
            "Failed to remove active order from rider tracking Redis set"
        );
    }
}

/**
 * Transitions a rider back to AVAILABLE strictly when they have zero remaining
 * active assigned deliveries (respecting multi-order capacity).
 * Caller MUST already hold locks on `orders` and `rider_profiles` in standard order.
 */
export async function releaseRiderIfIdleInTx(
    tx: Prisma.TransactionClient,
    riderUserId: string,
    excludeOrderId?: string
): Promise<{ riderProfileId: string | null; releasedToAvailable: boolean }> {
    const profile = await tx.riderProfile.findUnique({
        where: { userId: riderUserId },
        select: { id: true, status: true }
    });

    if (!profile) {
        return { riderProfileId: null, releasedToAvailable: false };
    }

    const remainingActiveOrders = await tx.order.count({
        where: {
            riderId: riderUserId,
            ...(excludeOrderId ? { id: { not: excludeOrderId } } : {}),
            status: {
                in: [...RIDER_ACTIVE_ORDER_STATUSES] as OrderStatus[]
            }
        }
    });

    if (remainingActiveOrders === 0 && profile.status === RiderStatus.ON_DELIVERY) {
        await tx.riderProfile.update({
            where: { id: profile.id },
            data: { status: RiderStatus.AVAILABLE }
        });
        return { riderProfileId: profile.id, releasedToAvailable: true };
    }

    return { riderProfileId: profile.id, releasedToAvailable: false };
}

/**
 * Ensures a Delivery record exists and marks RiderProfile.status = ON_DELIVERY.
 * Called inside the same transaction as `acceptDeliveryOffer` and `assignRiderToOrder`.
 * Caller MUST already hold row locks in order: `orders` -> `rider_profiles`.
 */
export async function ensureDeliveryAssignedInTx(
    tx: Prisma.TransactionClient,
    params: {
        orderId: string;
        riderUserId: string;
        riderProfileId: string;
        now?: Date;
    }
): Promise<{ delivery: DeliveryRecord; previousRiderProfileId: string | null }> {
    const { orderId, riderUserId, riderProfileId, now = new Date() } = params;

    const orderMeta = await tx.order.findUnique({
        where: { id: orderId },
        select: {
            deliveryLatitude: true,
            deliveryLongitude: true,
            restaurant: {
                select: {
                    latitude: true,
                    longitude: true
                }
            }
        }
    });

    const existing = await tx.delivery.findUnique({
        where: { orderId },
        select: {
            id: true,
            riderId: true,
            riderProfileId: true
        }
    });

    let previousRiderProfileId: string | null = null;
    if (existing && existing.riderId !== riderUserId) {
        previousRiderProfileId = existing.riderProfileId;
        await releaseRiderIfIdleInTx(tx, existing.riderId, orderId);
    }

    const pickupLatitude = orderMeta?.restaurant.latitude ?? null;
    const pickupLongitude = orderMeta?.restaurant.longitude ?? null;
    const dropoffLatitude = orderMeta?.deliveryLatitude ?? null;
    const dropoffLongitude = orderMeta?.deliveryLongitude ?? null;

    const delivery = existing
        ? await tx.delivery.update({
              where: { orderId },
              data: {
                  riderId: riderUserId,
                  riderProfileId,
                  status: DeliveryStatus.ASSIGNED,
                  assignedAt: now,
                  arrivedAtRestaurantAt: null,
                  pickedUpAt: null,
                  deliveredAt: null,
                  cancelledAt: null,
                  pickupLatitude,
                  pickupLongitude,
                  dropoffLatitude,
                  dropoffLongitude
              },
              select: DELIVERY_SELECT
          })
        : await tx.delivery.create({
              data: {
                  orderId,
                  riderId: riderUserId,
                  riderProfileId,
                  status: DeliveryStatus.ASSIGNED,
                  assignedAt: now,
                  pickupLatitude,
                  pickupLongitude,
                  dropoffLatitude,
                  dropoffLongitude
              },
              select: DELIVERY_SELECT
          });

    // Keep rider status aligned with active delivery assignment (never override OFFLINE silently unless already enforced upstream).
    await tx.riderProfile.updateMany({
        where: {
            id: riderProfileId,
            status: RiderStatus.AVAILABLE
        },
        data: {
            status: RiderStatus.ON_DELIVERY
        }
    });

    await tx.outboxEvent.create({
        data: {
            eventType: TRACKING_EVENTS.DELIVERY_ASSIGNED,
            aggregateId: orderId,
            payload: {
                orderId,
                deliveryId: delivery.id,
                riderId: riderUserId,
                riderProfileId,
                status: DeliveryStatus.ASSIGNED,
                assignedAt: now.toISOString()
            },
            status: OutboxStatus.PENDING
        }
    });

    return { delivery, previousRiderProfileId };
}

/**
 * Keeps Delivery status, timestamps, RiderProfile.status, and tracking OutboxEvent
 * synchronized whenever an Order transitions to OUT_FOR_DELIVERY, DELIVERED, or CANCELLED.
 */
export async function syncDeliveryOnOrderStatusInTx(
    tx: Prisma.TransactionClient,
    params: {
        orderId: string;
        riderUserId: string | null;
        newOrderStatus: OrderStatus;
        coordinates?: { latitude: number; longitude: number } | null;
        now?: Date;
    }
): Promise<{
    delivery: DeliveryRecord | null;
    riderProfileId: string | null;
    isTerminal: boolean;
}> {
    const { orderId, riderUserId, newOrderStatus, coordinates = null, now = new Date() } =
        params;

    if (
        newOrderStatus !== OrderStatus.OUT_FOR_DELIVERY &&
        newOrderStatus !== OrderStatus.DELIVERED &&
        newOrderStatus !== OrderStatus.CANCELLED &&
        newOrderStatus !== OrderStatus.REJECTED
    ) {
        return { delivery: null, riderProfileId: null, isTerminal: false };
    }

    const existing = await tx.delivery.findUnique({
        where: { orderId },
        select: {
            id: true,
            riderId: true,
            riderProfileId: true,
            status: true,
            pickedUpAt: true
        }
    });

    const locationUpdate = coordinates
        ? {
              lastLatitude: coordinates.latitude,
              lastLongitude: coordinates.longitude,
              lastLocationAt: now
          }
        : {};

    if (!existing) {
        if (riderUserId && newOrderStatus === OrderStatus.DELIVERED) {
            const released = await releaseRiderIfIdleInTx(tx, riderUserId, orderId);
            return {
                delivery: null,
                riderProfileId: released.riderProfileId,
                isTerminal: true
            };
        }
        return {
            delivery: null,
            riderProfileId: null,
            isTerminal:
                newOrderStatus === OrderStatus.DELIVERED ||
                newOrderStatus === OrderStatus.CANCELLED ||
                newOrderStatus === OrderStatus.REJECTED
        };
    }

    if (newOrderStatus === OrderStatus.OUT_FOR_DELIVERY) {
        const delivery = await tx.delivery.update({
            where: { id: existing.id },
            data: {
                status: DeliveryStatus.PICKED_UP,
                pickedUpAt: existing.pickedUpAt ?? now,
                ...locationUpdate
            },
            select: DELIVERY_SELECT
        });

        await tx.outboxEvent.create({
            data: {
                eventType: TRACKING_EVENTS.DELIVERY_PICKED_UP,
                aggregateId: orderId,
                payload: {
                    orderId,
                    deliveryId: delivery.id,
                    riderId: delivery.riderId,
                    status: DeliveryStatus.PICKED_UP,
                    pickedUpAt: delivery.pickedUpAt?.toISOString() ?? now.toISOString()
                },
                status: OutboxStatus.PENDING
            }
        });

        return {
            delivery,
            riderProfileId: existing.riderProfileId,
            isTerminal: false
        };
    }

    if (newOrderStatus === OrderStatus.DELIVERED) {
        const delivery = await tx.delivery.update({
            where: { id: existing.id },
            data: {
                status: DeliveryStatus.DELIVERED,
                deliveredAt: now,
                etaMinutes: 0,
                distanceRemainingKm: 0,
                etaUpdatedAt: now,
                ...locationUpdate
            },
            select: DELIVERY_SELECT
        });

        await releaseRiderIfIdleInTx(tx, existing.riderId, orderId);

        await tx.outboxEvent.create({
            data: {
                eventType: TRACKING_EVENTS.DELIVERY_DELIVERED,
                aggregateId: orderId,
                payload: {
                    orderId,
                    deliveryId: delivery.id,
                    riderId: delivery.riderId,
                    status: DeliveryStatus.DELIVERED,
                    deliveredAt: now.toISOString()
                },
                status: OutboxStatus.PENDING
            }
        });

        return {
            delivery,
            riderProfileId: existing.riderProfileId,
            isTerminal: true
        };
    }

    // CANCELLED / REJECTED
    const delivery = await tx.delivery.update({
        where: { id: existing.id },
        data: {
            status: DeliveryStatus.CANCELLED,
            cancelledAt: now
        },
        select: DELIVERY_SELECT
    });

    await releaseRiderIfIdleInTx(tx, existing.riderId, orderId);

    await tx.outboxEvent.create({
        data: {
            eventType: TRACKING_EVENTS.DELIVERY_CANCELLED,
            aggregateId: orderId,
            payload: {
                orderId,
                deliveryId: delivery.id,
                riderId: delivery.riderId,
                status: DeliveryStatus.CANCELLED,
                cancelledAt: now.toISOString()
            },
            status: OutboxStatus.PENDING
        }
    });

    return {
        delivery,
        riderProfileId: existing.riderProfileId,
        isTerminal: true
    };
}

/**
 * Best-effort post-commit hook: updates Redis active-order index, rebuilds snapshot cache,
 * and publishes real-time SSE lifecycle events immediately (<50 ms latency).
 */
export async function publishDeliveryLifecycleUpdateSafely(params: {
    orderId: string;
    orderStatus: OrderStatus;
    deliveryStatus: DeliveryStatus | null;
    riderProfileId: string | null;
    previousRiderProfileId?: string | null;
    isTerminal: boolean;
    eventAt?: Date;
}): Promise<void> {
    const {
        orderId,
        orderStatus,
        deliveryStatus,
        riderProfileId,
        previousRiderProfileId = null,
        isTerminal,
        eventAt = new Date()
    } = params;

    if (previousRiderProfileId && previousRiderProfileId !== riderProfileId) {
        await removeActiveOrderFromRiderCache(previousRiderProfileId, orderId);
    }

    if (riderProfileId) {
        if (isTerminal) {
            await removeActiveOrderFromRiderCache(riderProfileId, orderId);
        } else {
            await addActiveOrderToRiderCache(riderProfileId, orderId);
        }
    }

    const snapshot = await buildTrackingSnapshot(orderId).catch((err) => {
        logger.warn({ err, orderId }, "Failed rebuilding tracking snapshot after status change");
        return null;
    });

    await publishTrackingEvent({
        orderId,
        event: SSE_EVENT_TYPES.STATUS_CHANGED,
        payload: {
            orderId,
            orderStatus,
            deliveryStatus,
            eta: snapshot?.eta ?? null,
            delivery: snapshot?.delivery ?? null,
            updatedAt: eventAt.toISOString()
        },
        emittedAt: eventAt
    });

    if (isTerminal) {
        await publishTrackingEvent({
            orderId,
            event: SSE_EVENT_TYPES.COMPLETED,
            payload: {
                orderId,
                orderStatus,
                deliveryStatus,
                completedAt: eventAt.toISOString()
            },
            emittedAt: eventAt
        });
    }
}

export async function getDeliveryByOrderId(
    orderId: string,
    actor: TrackingActor
): Promise<DeliveryRecord> {
    await authorizeOrderTrackingAccess(orderId, actor);

    const delivery = await prisma.delivery.findUnique({
        where: { orderId },
        select: DELIVERY_SELECT
    });

    if (!delivery) {
        throw new AppError(
            404,
            "Delivery has not been assigned for this order yet",
            TRACKING_ERROR_CODES.DELIVERY_NOT_FOUND
        );
    }

    return delivery;
}

export async function listActiveDeliveriesForRider(
    actor: TrackingActor
): Promise<DeliveryRecord[]> {
    if (actor.role !== Role.RIDER) {
        throw new AppError(
            403,
            "Only riders can list active deliveries",
            TRACKING_ERROR_CODES.DELIVERY_FORBIDDEN
        );
    }

    return prisma.delivery.findMany({
        where: {
            riderId: actor.id,
            status: {
                in: [...ACTIVE_DELIVERY_STATUSES] as DeliveryStatus[]
            }
        },
        orderBy: { assignedAt: "asc" },
        select: DELIVERY_SELECT
    });
}

function assertCanExecuteDeliveryAction(
    delivery: { riderId: string },
    actor: TrackingActor
): void {
    if (actor.role === Role.ADMIN) {
        return;
    }
    if (actor.role !== Role.RIDER || delivery.riderId !== actor.id) {
        throw new AppError(
            403,
            "Only the assigned rider or an admin can update this delivery",
            TRACKING_ERROR_CODES.DELIVERY_FORBIDDEN
        );
    }
}

export async function markArrivedAtRestaurant(
    orderId: string,
    actor: TrackingActor,
    input: DeliveryActionInput = {}
): Promise<DeliveryActionResult> {
    const result = await prisma.$transaction(async (tx) => {
        // Strict lock order: orders -> rider_profiles -> deliveries
        const orderRows = await tx.$queryRaw<Array<{ id: string; status: OrderStatus; riderId: string | null }>>`
            SELECT id, status, "riderId"
            FROM orders
            WHERE id = ${orderId}::uuid
            FOR UPDATE
        `;
        if (orderRows.length === 0) {
            throw new AppError(404, "Order not found", ORDER_ERROR_CODES.ORDER_NOT_FOUND);
        }
        const order = orderRows[0];

        if (order.riderId) {
            await tx.$queryRaw<Array<{ id: string }>>`
                SELECT id FROM rider_profiles WHERE "userId" = ${order.riderId}::uuid FOR UPDATE
            `;
        }

        const deliveryRows = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM deliveries WHERE "orderId" = ${orderId}::uuid FOR UPDATE
        `;
        if (deliveryRows.length === 0) {
            throw new AppError(
                404,
                "Delivery record not found for this order",
                TRACKING_ERROR_CODES.DELIVERY_NOT_FOUND
            );
        }

        const delivery = await tx.delivery.findUniqueOrThrow({
            where: { orderId },
            select: DELIVERY_SELECT
        });

        assertCanExecuteDeliveryAction(delivery, actor);

        // Idempotent when already ARRIVED_AT_RESTAURANT.
        if (delivery.status === DeliveryStatus.ARRIVED_AT_RESTAURANT) {
            return {
                delivery,
                orderStatus: order.status,
                changed: false
            };
        }

        if (delivery.status !== DeliveryStatus.ASSIGNED) {
            throw new AppError(
                409,
                `Cannot mark arrived at restaurant from delivery status ${delivery.status}`,
                TRACKING_ERROR_CODES.INVALID_DELIVERY_TRANSITION
            );
        }

        if (order.status !== OrderStatus.READY_FOR_PICKUP) {
            throw new AppError(
                409,
                `Order must be READY_FOR_PICKUP to mark rider arrived (current: ${order.status})`,
                TRACKING_ERROR_CODES.INVALID_DELIVERY_TRANSITION
            );
        }

        const now = new Date();
        const hasCoords = input.latitude !== undefined && input.longitude !== undefined;

        const updated = await tx.delivery.update({
            where: { id: delivery.id },
            data: {
                status: DeliveryStatus.ARRIVED_AT_RESTAURANT,
                arrivedAtRestaurantAt: now,
                ...(hasCoords
                    ? {
                          lastLatitude: input.latitude,
                          lastLongitude: input.longitude,
                          lastLocationAt: now
                      }
                    : {})
            },
            select: DELIVERY_SELECT
        });

        await tx.orderStatusHistory.create({
            data: {
                orderId,
                previousStatus: order.status,
                newStatus: order.status,
                changedBy: actor.id,
                note: input.note ?? "Rider arrived at restaurant"
            }
        });

        await tx.outboxEvent.create({
            data: {
                eventType: TRACKING_EVENTS.DELIVERY_ARRIVED_RESTAURANT,
                aggregateId: orderId,
                payload: {
                    orderId,
                    deliveryId: updated.id,
                    riderId: updated.riderId,
                    status: DeliveryStatus.ARRIVED_AT_RESTAURANT,
                    arrivedAtRestaurantAt: now.toISOString()
                },
                status: OutboxStatus.PENDING
            }
        });

        return {
            delivery: updated,
            orderStatus: order.status,
            changed: true
        };
    });

    if (result.changed) {
        await publishDeliveryLifecycleUpdateSafely({
            orderId,
            orderStatus: result.orderStatus,
            deliveryStatus: result.delivery.status,
            riderProfileId: result.delivery.riderProfileId,
            isTerminal: false,
            eventAt: result.delivery.arrivedAtRestaurantAt ?? new Date()
        });
    }

    return {
        delivery: result.delivery,
        orderStatus: result.orderStatus
    };
}

export async function markOrderPickedUp(
    orderId: string,
    actor: TrackingActor,
    input: DeliveryActionInput = {}
): Promise<DeliveryActionResult> {
    const now = new Date();
    const hasCoords = input.latitude !== undefined && input.longitude !== undefined;

    const outcome = await prisma.$transaction(async (tx) => {
        // Strict lock order: orders -> rider_profiles -> deliveries
        const orderRows = await tx.$queryRaw<Array<{ id: string; status: OrderStatus; riderId: string | null }>>`
            SELECT id, status, "riderId"
            FROM orders
            WHERE id = ${orderId}::uuid
            FOR UPDATE
        `;
        if (orderRows.length === 0) {
            throw new AppError(404, "Order not found", ORDER_ERROR_CODES.ORDER_NOT_FOUND);
        }
        const order = orderRows[0];

        if (order.riderId) {
            await tx.$queryRaw<Array<{ id: string }>>`
                SELECT id FROM rider_profiles WHERE "userId" = ${order.riderId}::uuid FOR UPDATE
            `;
        }

        const deliveryRows = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM deliveries WHERE "orderId" = ${orderId}::uuid FOR UPDATE
        `;
        if (deliveryRows.length === 0) {
            throw new AppError(
                404,
                "Delivery record not found for this order",
                TRACKING_ERROR_CODES.DELIVERY_NOT_FOUND
            );
        }

        const existingDelivery = await tx.delivery.findUniqueOrThrow({
            where: { orderId },
            select: DELIVERY_SELECT
        });

        assertCanExecuteDeliveryAction(existingDelivery, actor);

        if (order.status !== OrderStatus.READY_FOR_PICKUP) {
            throw new AppError(
                409,
                `Order cannot be picked up from status ${order.status}`,
                TRACKING_ERROR_CODES.INVALID_DELIVERY_TRANSITION
            );
        }

        if (
            existingDelivery.status !== DeliveryStatus.ASSIGNED &&
            existingDelivery.status !== DeliveryStatus.ARRIVED_AT_RESTAURANT
        ) {
            throw new AppError(
                409,
                `Delivery cannot be picked up from status ${existingDelivery.status}`,
                TRACKING_ERROR_CODES.INVALID_DELIVERY_TRANSITION
            );
        }

        await tx.order.update({
            where: { id: orderId },
            data: { status: OrderStatus.OUT_FOR_DELIVERY }
        });

        await tx.orderStatusHistory.create({
            data: {
                orderId,
                previousStatus: OrderStatus.READY_FOR_PICKUP,
                newStatus: OrderStatus.OUT_FOR_DELIVERY,
                changedBy: actor.id,
                note: input.note ?? "Order picked up from restaurant"
            }
        });

        const synced = await syncDeliveryOnOrderStatusInTx(tx, {
            orderId,
            riderUserId: order.riderId,
            newOrderStatus: OrderStatus.OUT_FOR_DELIVERY,
            coordinates: hasCoords
                ? { latitude: input.latitude!, longitude: input.longitude! }
                : null,
            now
        });

        return {
            delivery: synced.delivery!,
            riderProfileId: synced.riderProfileId
        };
    });

    await publishDeliveryLifecycleUpdateSafely({
        orderId,
        orderStatus: OrderStatus.OUT_FOR_DELIVERY,
        deliveryStatus: outcome.delivery.status,
        riderProfileId: outcome.riderProfileId,
        isTerminal: false,
        eventAt: now
    });

    logger.info(
        { orderId, deliveryId: outcome.delivery.id, actorId: actor.id },
        "Order picked up; delivery is now en route to customer"
    );

    return {
        delivery: outcome.delivery,
        orderStatus: OrderStatus.OUT_FOR_DELIVERY
    };
}

export async function markOrderDelivered(
    orderId: string,
    actor: TrackingActor,
    input: DeliveryActionInput = {}
): Promise<DeliveryActionResult> {
    const now = new Date();
    const hasCoords = input.latitude !== undefined && input.longitude !== undefined;

    const outcome = await prisma.$transaction(async (tx) => {
        // Strict lock order: orders -> rider_profiles -> deliveries
        const orderRows = await tx.$queryRaw<Array<{ id: string; status: OrderStatus; riderId: string | null }>>`
            SELECT id, status, "riderId"
            FROM orders
            WHERE id = ${orderId}::uuid
            FOR UPDATE
        `;
        if (orderRows.length === 0) {
            throw new AppError(404, "Order not found", ORDER_ERROR_CODES.ORDER_NOT_FOUND);
        }
        const order = orderRows[0];

        if (order.riderId) {
            await tx.$queryRaw<Array<{ id: string }>>`
                SELECT id FROM rider_profiles WHERE "userId" = ${order.riderId}::uuid FOR UPDATE
            `;
        }

        const deliveryRows = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM deliveries WHERE "orderId" = ${orderId}::uuid FOR UPDATE
        `;
        if (deliveryRows.length === 0) {
            throw new AppError(
                404,
                "Delivery record not found for this order",
                TRACKING_ERROR_CODES.DELIVERY_NOT_FOUND
            );
        }

        const existingDelivery = await tx.delivery.findUniqueOrThrow({
            where: { orderId },
            select: DELIVERY_SELECT
        });

        assertCanExecuteDeliveryAction(existingDelivery, actor);

        if (order.status !== OrderStatus.OUT_FOR_DELIVERY) {
            throw new AppError(
                409,
                `Order cannot be delivered from status ${order.status}`,
                TRACKING_ERROR_CODES.INVALID_DELIVERY_TRANSITION
            );
        }

        if (existingDelivery.status !== DeliveryStatus.PICKED_UP) {
            throw new AppError(
                409,
                `Delivery cannot be completed from status ${existingDelivery.status}`,
                TRACKING_ERROR_CODES.INVALID_DELIVERY_TRANSITION
            );
        }

        await tx.order.update({
            where: { id: orderId },
            data: { status: OrderStatus.DELIVERED }
        });

        await tx.orderStatusHistory.create({
            data: {
                orderId,
                previousStatus: OrderStatus.OUT_FOR_DELIVERY,
                newStatus: OrderStatus.DELIVERED,
                changedBy: actor.id,
                note: input.note ?? "Order delivered to customer"
            }
        });

        const synced = await syncDeliveryOnOrderStatusInTx(tx, {
            orderId,
            riderUserId: order.riderId,
            newOrderStatus: OrderStatus.DELIVERED,
            coordinates: hasCoords
                ? { latitude: input.latitude!, longitude: input.longitude! }
                : null,
            now
        });

        return {
            delivery: synced.delivery!,
            riderProfileId: synced.riderProfileId
        };
    });

    await publishDeliveryLifecycleUpdateSafely({
        orderId,
        orderStatus: OrderStatus.DELIVERED,
        deliveryStatus: outcome.delivery.status,
        riderProfileId: outcome.riderProfileId,
        isTerminal: true,
        eventAt: now
    });

    logger.info(
        { orderId, deliveryId: outcome.delivery.id, actorId: actor.id },
        "Order delivered and tracking completed"
    );

    return {
        delivery: outcome.delivery,
        orderStatus: OrderStatus.DELIVERED
    };
}
