import { DeliveryStatus, OrderStatus, Role } from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { redis } from "../../config/redis.js";
import { logger } from "../../config/logger.js";
import { AppError } from "../../shared/errors/app-error.js";
import { ORDER_ERROR_CODES } from "../orders/order.constants.js";
import { computeDeliveryEta } from "./eta.service.js";
import {
    TERMINAL_ORDER_STATUS_SET,
    TRACKING_CONFIG,
    TRACKING_ERROR_CODES,
    TRACKING_REDIS_KEYS
} from "./tracking.constants.js";
import type {
    LocationHistoryPoint,
    LocationHistoryQuery,
    TrackingActor,
    TrackingLocationSnapshot,
    TrackingSnapshot
} from "./tracking.types.js";

function assertTrackingReadAccess(params: {
    orderId: string;
    customerId: string;
    restaurantOwnerId: string;
    riderId: string | null;
    actor: TrackingActor;
}): void {
    const { orderId, customerId, restaurantOwnerId, riderId, actor } = params;

    const allowed =
        actor.role === Role.ADMIN ||
        (actor.role === Role.CUSTOMER && customerId === actor.id) ||
        (actor.role === Role.RESTAURANT && restaurantOwnerId === actor.id) ||
        (actor.role === Role.RIDER && riderId !== null && riderId === actor.id);

    if (!allowed) {
        logger.warn(
            { orderId, actorId: actor.id, actorRole: actor.role },
            "Security event: unauthorized tracking read attempt"
        );
        throw new AppError(
            403,
            "You do not have permission to track this order",
            TRACKING_ERROR_CODES.DELIVERY_FORBIDDEN
        );
    }
}

export async function authorizeOrderTrackingAccess(
    orderId: string,
    actor: TrackingActor
): Promise<void> {
    const order = await prisma.order.findUnique({
        where: { id: orderId },
        select: {
            id: true,
            customerId: true,
            riderId: true,
            restaurant: {
                select: { ownerId: true }
            }
        }
    });

    if (!order) {
        throw new AppError(404, "Order not found", ORDER_ERROR_CODES.ORDER_NOT_FOUND);
    }

    assertTrackingReadAccess({
        orderId: order.id,
        customerId: order.customerId,
        restaurantOwnerId: order.restaurant.ownerId,
        riderId: order.riderId,
        actor
    });
}

async function readRiderMetaFromRedis(
    riderProfileId: string
): Promise<TrackingLocationSnapshot | null> {
    try {
        const meta = await redis.hgetall(TRACKING_REDIS_KEYS.riderMeta(riderProfileId));
        if (!meta || !meta.latitude || !meta.longitude || !meta.updatedAt) {
            return null;
        }

        const latitude = Number(meta.latitude);
        const longitude = Number(meta.longitude);
        const updatedAtMs = Number(meta.updatedAt);

        if (
            !Number.isFinite(latitude) ||
            !Number.isFinite(longitude) ||
            !Number.isFinite(updatedAtMs)
        ) {
            return null;
        }

        const heading =
            meta.heading !== undefined && meta.heading !== "" ? Number(meta.heading) : null;
        const speedMps =
            meta.speedMps !== undefined && meta.speedMps !== "" ? Number(meta.speedMps) : null;

        return {
            latitude,
            longitude,
            heading: heading !== null && Number.isFinite(heading) ? heading : null,
            speedMps: speedMps !== null && Number.isFinite(speedMps) ? speedMps : null,
            updatedAt: new Date(updatedAtMs).toISOString(),
            isStale: Date.now() - updatedAtMs > TRACKING_CONFIG.LOCATION_STALE_THRESHOLD_MS
        };
    } catch (error) {
        logger.warn(
            { err: error, riderProfileId },
            "Failed to read rider tracking meta from Redis; falling back to DB"
        );
        return null;
    }
}

export async function cacheTrackingSnapshotBestEffort(
    snapshot: TrackingSnapshot
): Promise<void> {
    try {
        const isTerminal = TERMINAL_ORDER_STATUS_SET.has(snapshot.orderStatus);
        const ttl = isTerminal
            ? TRACKING_CONFIG.ORDER_SNAPSHOT_TERMINAL_TTL_SECONDS
            : TRACKING_CONFIG.ORDER_SNAPSHOT_ACTIVE_TTL_SECONDS;

        await redis.set(
            TRACKING_REDIS_KEYS.orderSnapshot(snapshot.orderId),
            JSON.stringify(snapshot),
            "EX",
            ttl
        );
    } catch (error) {
        logger.warn(
            { err: error, orderId: snapshot.orderId },
            "Failed to cache tracking snapshot in Redis"
        );
    }
}

export async function buildTrackingSnapshot(
    orderId: string
): Promise<TrackingSnapshot | null> {
    const order = await prisma.order.findUnique({
        where: { id: orderId },
        select: {
            id: true,
            status: true,
            customerId: true,
            riderId: true,
            deliveryAddress: true,
            deliveryLatitude: true,
            deliveryLongitude: true,
            updatedAt: true,
            restaurant: {
                select: {
                    id: true,
                    name: true,
                    address: true,
                    latitude: true,
                    longitude: true,
                    ownerId: true
                }
            },
            delivery: {
                select: {
                    id: true,
                    status: true,
                    assignedAt: true,
                    arrivedAtRestaurantAt: true,
                    pickedUpAt: true,
                    deliveredAt: true,
                    cancelledAt: true,
                    riderProfileId: true,
                    lastLatitude: true,
                    lastLongitude: true,
                    lastLocationAt: true,
                    rider: {
                        select: {
                            name: true
                        }
                    },
                    riderProfile: {
                        select: {
                            id: true,
                            vehicleModel: true,
                            vehicleRegistration: true
                        }
                    }
                }
            }
        }
    });

    if (!order) {
        return null;
    }

    const isTerminal = TERMINAL_ORDER_STATUS_SET.has(order.status);
    let riderLocation: TrackingLocationSnapshot | null = null;

    // Never expose live rider GPS after an order reaches a terminal state.
    if (order.delivery && !isTerminal) {
        riderLocation = await readRiderMetaFromRedis(order.delivery.riderProfileId);

        if (
            !riderLocation &&
            order.delivery.lastLatitude !== null &&
            order.delivery.lastLongitude !== null &&
            order.delivery.lastLocationAt !== null
        ) {
            riderLocation = {
                latitude: order.delivery.lastLatitude,
                longitude: order.delivery.lastLongitude,
                heading: null,
                speedMps: null,
                updatedAt: order.delivery.lastLocationAt.toISOString(),
                isStale:
                    Date.now() - order.delivery.lastLocationAt.getTime() >
                    TRACKING_CONFIG.LOCATION_STALE_THRESHOLD_MS
            };
        }
    }

    const restaurantLocation =
        order.restaurant.latitude !== null && order.restaurant.longitude !== null
            ? {
                  latitude: order.restaurant.latitude,
                  longitude: order.restaurant.longitude
              }
            : null;

    const destinationLocation =
        order.deliveryLatitude !== null && order.deliveryLongitude !== null
            ? {
                  latitude: order.deliveryLatitude,
                  longitude: order.deliveryLongitude
              }
            : null;

    const eta = await computeDeliveryEta({
        deliveryStatus: order.delivery?.status ?? null,
        riderLocation: riderLocation
            ? { latitude: riderLocation.latitude, longitude: riderLocation.longitude }
            : null,
        riderSpeedMps: riderLocation?.speedMps ?? null,
        restaurantLocation,
        destinationLocation
    });

    let lastEventId: string | null = null;
    try {
        lastEventId = await redis.get(TRACKING_REDIS_KEYS.orderSeq(order.id));
    } catch {
        // Optional metadata; safe to omit on Redis hiccup.
    }

    const snapshot: TrackingSnapshot = {
        orderId: order.id,
        orderStatus: order.status,
        delivery: order.delivery
            ? {
                  id: order.delivery.id,
                  status: order.delivery.status,
                  assignedAt: order.delivery.assignedAt.toISOString(),
                  arrivedAtRestaurantAt:
                      order.delivery.arrivedAtRestaurantAt?.toISOString() ?? null,
                  pickedUpAt: order.delivery.pickedUpAt?.toISOString() ?? null,
                  deliveredAt: order.delivery.deliveredAt?.toISOString() ?? null,
                  cancelledAt: order.delivery.cancelledAt?.toISOString() ?? null
              }
            : null,
        restaurant: {
            id: order.restaurant.id,
            name: order.restaurant.name,
            address: order.restaurant.address,
            latitude: order.restaurant.latitude,
            longitude: order.restaurant.longitude
        },
        destination: {
            address: order.deliveryAddress,
            latitude: order.deliveryLatitude,
            longitude: order.deliveryLongitude
        },
        rider: order.delivery
            ? {
                  id: order.delivery.riderProfile.id,
                  name: order.delivery.rider.name,
                  vehicleModel: order.delivery.riderProfile.vehicleModel,
                  vehicleRegistration: order.delivery.riderProfile.vehicleRegistration,
                  location: riderLocation
              }
            : null,
        eta,
        lastEventId,
        updatedAt: new Date().toISOString()
    };

    await cacheTrackingSnapshotBestEffort(snapshot);
    return snapshot;
}

export async function getTrackingSnapshot(
    orderId: string,
    actor: TrackingActor
): Promise<TrackingSnapshot> {
    await authorizeOrderTrackingAccess(orderId, actor);

    const snapshot = await buildTrackingSnapshot(orderId);
    if (!snapshot) {
        throw new AppError(404, "Order not found", ORDER_ERROR_CODES.ORDER_NOT_FOUND);
    }

    return snapshot;
}

export async function getOrderLocationHistory(
    orderId: string,
    actor: TrackingActor,
    query: LocationHistoryQuery
): Promise<{
    orderId: string;
    deliveryId: string | null;
    points: LocationHistoryPoint[];
}> {
    await authorizeOrderTrackingAccess(orderId, actor);

    const delivery = await prisma.delivery.findUnique({
        where: { orderId },
        select: { id: true, status: true }
    });

    if (!delivery) {
        return {
            orderId,
            deliveryId: null,
            points: []
        };
    }

    const recordedAtFilter: { gte?: Date; lte?: Date } = {};
    if (query.after) {
        recordedAtFilter.gte = new Date(query.after);
    }
    if (query.before) {
        recordedAtFilter.lte = new Date(query.before);
    }

    const rows = await prisma.deliveryLocationPoint.findMany({
        where: {
            deliveryId: delivery.id,
            ...(query.after || query.before ? { recordedAt: recordedAtFilter } : {})
        },
        orderBy: { recordedAt: "asc" },
        take: query.limit,
        select: {
            id: true,
            latitude: true,
            longitude: true,
            heading: true,
            speedMps: true,
            accuracyM: true,
            recordedAt: true
        }
    });

    return {
        orderId,
        deliveryId: delivery.id,
        points: rows.map((row) => ({
            id: row.id,
            latitude: row.latitude,
            longitude: row.longitude,
            heading: row.heading,
            speedMps: row.speedMps,
            accuracyM: row.accuracyM,
            recordedAt: row.recordedAt.toISOString()
        }))
    };
}

export async function refreshTrackingSnapshotAndCache(
    orderId: string
): Promise<TrackingSnapshot | null> {
    return buildTrackingSnapshot(orderId);
}

export function isTerminalOrderOrDeliveryStatus(
    orderStatus: OrderStatus,
    deliveryStatus?: DeliveryStatus | null
): boolean {
    if (TERMINAL_ORDER_STATUS_SET.has(orderStatus)) {
        return true;
    }
    return (
        deliveryStatus === DeliveryStatus.DELIVERED ||
        deliveryStatus === DeliveryStatus.CANCELLED
    );
}
