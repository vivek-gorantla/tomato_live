import { DeliveryStatus } from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { redis } from "../../config/redis.js";
import { logger } from "../../config/logger.js";
import {
    RIDER_HEARTBEAT_TTL_SECONDS,
    RIDER_REDIS_KEYS
} from "../riders/rider.constants.js";
import { computeDeliveryEta, haversineDistanceKm } from "./eta.service.js";
import { publishTrackingEvent } from "./sse/sse-hub.service.js";
import {
    ACTIVE_DELIVERY_STATUSES,
    SSE_EVENT_TYPES,
    TRACKING_CONFIG,
    TRACKING_REDIS_KEYS
} from "./tracking.constants.js";
import { buildTrackingSnapshot } from "./tracking.service.js";
import type {
    RiderLocationIngestionResult,
    RiderLocationTelemetryInput
} from "./tracking.types.js";

/**
 * Atomic Lua script: reject strictly older GPS timestamps while accepting equal/newer ones.
 * Updates riders:locations GEO set, heartbeat key, and rich tracking meta hash atomically.
 */
const UPDATE_RIDER_LOCATION_LUA = `
local metaKey = KEYS[1]
local geoKey = KEYS[2]
local heartbeatKey = KEYS[3]

local incomingTs = tonumber(ARGV[1])
local storedTs = tonumber(redis.call("HGET", metaKey, "updatedAt") or "0")

if incomingTs < storedTs then
    return 0
end

local riderProfileId = ARGV[2]
local lat = ARGV[3]
local lng = ARGV[4]
local heading = ARGV[5]
local speedMps = ARGV[6]
local accuracyM = ARGV[7]
local metaTtl = tonumber(ARGV[8])
local hbTtl = tonumber(ARGV[9])
local nowMs = ARGV[10]

redis.call("GEOADD", geoKey, lng, lat, riderProfileId)
redis.call("SET", heartbeatKey, nowMs, "EX", hbTtl)
redis.call("HSET", metaKey,
    "latitude", lat,
    "longitude", lng,
    "heading", heading,
    "speedMps", speedMps,
    "accuracyM", accuracyM,
    "updatedAt", tostring(incomingTs)
)
redis.call("EXPIRE", metaKey, metaTtl)
return 1
`;

function resolveValidatedTimestamp(rawRecordedAt: string | undefined, now: Date): number {
    const nowMs = now.getTime();
    if (!rawRecordedAt) {
        return nowMs;
    }

    const parsed = Date.parse(rawRecordedAt);
    if (!Number.isFinite(parsed)) {
        return nowMs;
    }

    // Clamp future-skewed device clocks so a single bad timestamp cannot lock out future pings.
    if (parsed > nowMs + TRACKING_CONFIG.FUTURE_TIMESTAMP_MAX_SKEW_MS) {
        return nowMs;
    }

    return parsed;
}

async function getOrHydrateActiveOrderIds(
    riderProfileId: string
): Promise<string[]> {
    const setKey = TRACKING_REDIS_KEYS.riderActiveOrders(riderProfileId);

    try {
        const cached = await redis.smembers(setKey);
        if (cached.length > 0) {
            return cached;
        }
    } catch (error) {
        logger.warn(
            { err: error, riderProfileId },
            "Failed reading active orders set from Redis; falling back to PostgreSQL"
        );
    }

    const activeDeliveries = await prisma.delivery.findMany({
        where: {
            riderProfileId,
            status: {
                in: [...ACTIVE_DELIVERY_STATUSES] as DeliveryStatus[]
            }
        },
        select: { orderId: true }
    });

    const orderIds = activeDeliveries.map((d) => d.orderId);
    if (orderIds.length > 0) {
        try {
            const pipeline = redis.pipeline();
            pipeline.sadd(setKey, ...orderIds);
            pipeline.expire(setKey, TRACKING_CONFIG.ACTIVE_ORDERS_TTL_SECONDS);
            await pipeline.exec();
        } catch (error) {
            logger.warn(
                { err: error, riderProfileId },
                "Failed warming active orders set in Redis"
            );
        }
    }

    return orderIds;
}

async function shouldPersistBreadcrumb(
    riderProfileId: string,
    latitude: number,
    longitude: number,
    timestampMs: number
): Promise<boolean> {
    const persistKey = TRACKING_REDIS_KEYS.riderPersist(riderProfileId);

    try {
        const last = await redis.hgetall(persistKey);
        if (!last || !last.savedAt || !last.latitude || !last.longitude) {
            return true;
        }

        const savedAt = Number(last.savedAt);
        const lastLat = Number(last.latitude);
        const lastLng = Number(last.longitude);

        if (
            !Number.isFinite(savedAt) ||
            !Number.isFinite(lastLat) ||
            !Number.isFinite(lastLng)
        ) {
            return true;
        }

        const elapsedMs = timestampMs - savedAt;
        if (elapsedMs >= TRACKING_CONFIG.PERSIST_MIN_INTERVAL_MS) {
            return true;
        }

        const movedMeters =
            haversineDistanceKm(
                { latitude: lastLat, longitude: lastLng },
                { latitude, longitude }
            ) * 1000;

        return movedMeters >= TRACKING_CONFIG.PERSIST_MIN_DISTANCE_METERS;
    } catch {
        return false;
    }
}

async function markBreadcrumbPersisted(
    riderProfileId: string,
    latitude: number,
    longitude: number,
    timestampMs: number
): Promise<void> {
    try {
        const persistKey = TRACKING_REDIS_KEYS.riderPersist(riderProfileId);
        const pipeline = redis.pipeline();
        pipeline.hset(persistKey, {
            latitude: String(latitude),
            longitude: String(longitude),
            savedAt: String(timestampMs)
        });
        pipeline.expire(persistKey, TRACKING_CONFIG.RIDER_PERSIST_TTL_SECONDS);
        await pipeline.exec();
    } catch (error) {
        logger.warn(
            { err: error, riderProfileId },
            "Failed updating breadcrumb persistence marker in Redis"
        );
    }
}

export async function ingestRiderLocation(
    riderProfileId: string,
    input: RiderLocationTelemetryInput
): Promise<RiderLocationIngestionResult> {
    const now = new Date();
    const recordedAtMs = resolveValidatedTimestamp(input.recordedAt, now);
    const updatedAtIso = new Date(recordedAtMs).toISOString();

    const accepted = (await redis.eval(
        UPDATE_RIDER_LOCATION_LUA,
        3,
        TRACKING_REDIS_KEYS.riderMeta(riderProfileId),
        RIDER_REDIS_KEYS.LOCATIONS,
        RIDER_REDIS_KEYS.heartbeat(riderProfileId),
        String(recordedAtMs),
        riderProfileId,
        String(input.latitude),
        String(input.longitude),
        input.heading !== null && input.heading !== undefined ? String(input.heading) : "",
        input.speedMps !== null && input.speedMps !== undefined ? String(input.speedMps) : "",
        input.accuracyM !== null && input.accuracyM !== undefined
            ? String(input.accuracyM)
            : "",
        String(TRACKING_CONFIG.RIDER_META_TTL_SECONDS),
        String(RIDER_HEARTBEAT_TTL_SECONDS),
        String(now.getTime())
    )) as number;

    if (accepted === 0) {
        logger.debug(
            { riderProfileId, recordedAt: updatedAtIso },
            "Ignored stale out-of-order rider GPS update"
        );
        return {
            riderId: riderProfileId,
            latitude: input.latitude,
            longitude: input.longitude,
            updatedAt: updatedAtIso,
            ignored: true,
            reason: "STALE_LOCATION",
            activeOrderCount: 0
        };
    }

    const activeOrderIds = await getOrHydrateActiveOrderIds(riderProfileId);
    if (activeOrderIds.length === 0) {
        return {
            riderId: riderProfileId,
            latitude: input.latitude,
            longitude: input.longitude,
            updatedAt: updatedAtIso,
            ignored: false,
            activeOrderCount: 0
        };
    }

    const shouldPersist = await shouldPersistBreadcrumb(
        riderProfileId,
        input.latitude,
        input.longitude,
        recordedAtMs
    );

    const activeDeliveries = await prisma.delivery.findMany({
        where: {
            orderId: { in: activeOrderIds },
            riderProfileId,
            status: {
                in: [...ACTIVE_DELIVERY_STATUSES] as DeliveryStatus[]
            }
        },
        select: {
            id: true,
            orderId: true,
            status: true,
            pickupLatitude: true,
            pickupLongitude: true,
            dropoffLatitude: true,
            dropoffLongitude: true
        }
    });

    // Clean stale entries from the Redis active-order Set if any order already completed.
    const liveOrderIds = new Set(activeDeliveries.map((d) => d.orderId));
    const staleIds = activeOrderIds.filter((id) => !liveOrderIds.has(id));
    if (staleIds.length > 0) {
        redis
            .srem(TRACKING_REDIS_KEYS.riderActiveOrders(riderProfileId), ...staleIds)
            .catch(() => {});
    }

    const recordedAtDate = new Date(recordedAtMs);

    await Promise.allSettled(
        activeDeliveries.map(async (delivery) => {
            const restaurantLocation =
                delivery.pickupLatitude !== null && delivery.pickupLongitude !== null
                    ? {
                          latitude: delivery.pickupLatitude,
                          longitude: delivery.pickupLongitude
                      }
                    : null;

            const destinationLocation =
                delivery.dropoffLatitude !== null && delivery.dropoffLongitude !== null
                    ? {
                          latitude: delivery.dropoffLatitude,
                          longitude: delivery.dropoffLongitude
                      }
                    : null;

            const eta = await computeDeliveryEta({
                deliveryStatus: delivery.status,
                riderLocation: {
                    latitude: input.latitude,
                    longitude: input.longitude
                },
                riderSpeedMps: input.speedMps ?? null,
                restaurantLocation,
                destinationLocation,
                now: recordedAtDate
            });

            await publishTrackingEvent({
                orderId: delivery.orderId,
                event: SSE_EVENT_TYPES.LOCATION_UPDATED,
                payload: {
                    orderId: delivery.orderId,
                    deliveryId: delivery.id,
                    riderId: riderProfileId,
                    latitude: input.latitude,
                    longitude: input.longitude,
                    heading: input.heading ?? null,
                    speedMps: input.speedMps ?? null,
                    accuracyM: input.accuracyM ?? null,
                    updatedAt: updatedAtIso,
                    eta
                },
                emittedAt: recordedAtDate
            });

            // Keep cached snapshot updated best-effort for instant GET/SSE joins.
            await buildTrackingSnapshot(delivery.orderId).catch(() => {});

            if (shouldPersist) {
                await prisma.$transaction([
                    prisma.deliveryLocationPoint.create({
                        data: {
                            deliveryId: delivery.id,
                            latitude: input.latitude,
                            longitude: input.longitude,
                            heading: input.heading ?? null,
                            speedMps: input.speedMps ?? null,
                            accuracyM: input.accuracyM ?? null,
                            recordedAt: recordedAtDate
                        }
                    }),
                    prisma.delivery.update({
                        where: { id: delivery.id },
                        data: {
                            lastLatitude: input.latitude,
                            lastLongitude: input.longitude,
                            lastLocationAt: recordedAtDate,
                            ...(eta
                                ? {
                                      etaMinutes: eta.minutes,
                                      distanceRemainingKm: eta.distanceKm,
                                      etaUpdatedAt: recordedAtDate
                                  }
                                : {})
                        }
                    })
                ]);
            }
        })
    );

    if (shouldPersist && activeDeliveries.length > 0) {
        await markBreadcrumbPersisted(
            riderProfileId,
            input.latitude,
            input.longitude,
            recordedAtMs
        );
    }

    return {
        riderId: riderProfileId,
        latitude: input.latitude,
        longitude: input.longitude,
        updatedAt: updatedAtIso,
        ignored: false,
        activeOrderCount: activeDeliveries.length
    };
}
