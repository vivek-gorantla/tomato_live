import { OrderStatus } from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { logger } from "../../config/logger.js";
import { DISPATCH_CONFIG, SURGE_CONFIG } from "./dispatch.constants.js";
import { filterActiveRiders, findNearByRiders } from "./dispatch.service.js";
import type { Coordinates } from "./dispatch.types.js";

export type SurgeLevel = "NORMAL" | "ELEVATED" | "HIGH" | "CRITICAL";

export interface ZoneSurgeState {
    level: SurgeLevel;
    multiplier: number;
    demandCount: number;
    supplyCount: number;
    demandSupplyRatio: number;
    recommendedRadiusKm: number;
    extraBatchDetourKm: number;
    computedAt: string;
}

const KM_PER_DEGREE_LAT = 111.32;

export function classifySurgeFromCounts(
    demandCount: number,
    supplyCount: number,
    now: Date = new Date()
): ZoneSurgeState {
    const demandSupplyRatio =
        supplyCount === 0
            ? demandCount > 0
                ? Number.POSITIVE_INFINITY
                : 0
            : Number((demandCount / supplyCount).toFixed(2));

    let level: SurgeLevel = "NORMAL";
    let multiplier: number = SURGE_CONFIG.NORMAL_MULTIPLIER;
    let recommendedRadiusKm: number = SURGE_CONFIG.NORMAL_RADIUS_KM;
    let extraBatchDetourKm = 0;

    if (
        (supplyCount === 0 && demandCount > 0) ||
        demandSupplyRatio >= SURGE_CONFIG.CRITICAL_RATIO
    ) {
        level = "CRITICAL";
        multiplier = SURGE_CONFIG.CRITICAL_MULTIPLIER;
        recommendedRadiusKm = Math.min(
            SURGE_CONFIG.CRITICAL_RADIUS_KM,
            DISPATCH_CONFIG.MAX_SURGE_SEARCH_RADIUS_KM
        );
        extraBatchDetourKm = SURGE_CONFIG.CRITICAL_EXTRA_DETOUR_KM;
    } else if (demandSupplyRatio >= SURGE_CONFIG.HIGH_RATIO) {
        level = "HIGH";
        multiplier = SURGE_CONFIG.HIGH_MULTIPLIER;
        recommendedRadiusKm = Math.min(
            SURGE_CONFIG.HIGH_RADIUS_KM,
            DISPATCH_CONFIG.MAX_SURGE_SEARCH_RADIUS_KM
        );
        extraBatchDetourKm = SURGE_CONFIG.HIGH_EXTRA_DETOUR_KM;
    } else if (demandSupplyRatio >= SURGE_CONFIG.ELEVATED_RATIO) {
        level = "ELEVATED";
        multiplier = SURGE_CONFIG.ELEVATED_MULTIPLIER;
        recommendedRadiusKm = Math.min(
            SURGE_CONFIG.ELEVATED_RADIUS_KM,
            DISPATCH_CONFIG.MAX_SURGE_SEARCH_RADIUS_KM
        );
        extraBatchDetourKm = SURGE_CONFIG.ELEVATED_EXTRA_DETOUR_KM;
    }

    return {
        level,
        multiplier,
        demandCount,
        supplyCount,
        demandSupplyRatio: Number.isFinite(demandSupplyRatio) ? demandSupplyRatio : demandCount,
        recommendedRadiusKm,
        extraBatchDetourKm,
        computedAt: now.toISOString()
    };
}

/**
 * Computes live zone surge state around a coordinate from:
 * - Demand: unassigned READY_FOR_PICKUP orders within the base radius bounding box
 * - Supply: online riders with active Redis heartbeats within the base radius
 */
export async function computeZoneSurge(
    coordinates: Coordinates,
    radiusKm: number = DISPATCH_CONFIG.MAX_SEARCH_RADIUS_KM
): Promise<ZoneSurgeState> {
    if (typeof prisma.order.count !== "function") {
        return classifySurgeFromCounts(0, 0);
    }

    const latDelta = radiusKm / KM_PER_DEGREE_LAT;
    const cosLat = Math.max(0.1, Math.cos((coordinates.latitude * Math.PI) / 180));
    const lngDelta = radiusKm / (KM_PER_DEGREE_LAT * cosLat);

    try {
        const [demandCount, nearbyRiders] = await Promise.all([
            prisma.order.count({
                where: {
                    status: OrderStatus.READY_FOR_PICKUP,
                    riderId: null,
                    restaurant: {
                        latitude: {
                            gte: coordinates.latitude - latDelta,
                            lte: coordinates.latitude + latDelta
                        },
                        longitude: {
                            gte: coordinates.longitude - lngDelta,
                            lte: coordinates.longitude + lngDelta
                        }
                    }
                }
            }),
            findNearByRiders(coordinates)
        ]);

        const activeRiders = await filterActiveRiders(nearbyRiders);
        const state = classifySurgeFromCounts(demandCount, activeRiders.length);

        logger.debug(
            {
                latitude: coordinates.latitude,
                longitude: coordinates.longitude,
                surgeLevel: state.level,
                multiplier: state.multiplier,
                demandCount: state.demandCount,
                supplyCount: state.supplyCount,
                recommendedRadiusKm: state.recommendedRadiusKm
            },
            "Computed zone surge state"
        );

        return state;
    } catch (error) {
        logger.warn(
            { err: error, latitude: coordinates.latitude, longitude: coordinates.longitude },
            "Failed computing zone surge; falling back to NORMAL"
        );
        return classifySurgeFromCounts(0, 0);
    }
}
