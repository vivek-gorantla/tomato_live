import { DeliveryStatus } from "../../generated/prisma/enums.js";
import { ETA_CONFIG } from "./tracking.constants.js";
import type {
    Coordinates,
    EtaContext,
    EtaResult,
    RoutingEtaProvider
} from "./tracking.types.js";

const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
    return (degrees * Math.PI) / 180;
}

export function haversineDistanceKm(from: Coordinates, to: Coordinates): number {
    const dLat = toRadians(to.latitude - from.latitude);
    const dLng = toRadians(to.longitude - from.longitude);

    const sinLat = Math.sin(dLat / 2);
    const sinLng = Math.sin(dLng / 2);

    const a =
        sinLat * sinLat +
        Math.cos(toRadians(from.latitude)) *
            Math.cos(toRadians(to.latitude)) *
            sinLng *
            sinLng;

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
    return EARTH_RADIUS_KM * c;
}

export function computeEffectiveSpeedKmh(speedMps?: number | null): number {
    const defaultKmh = ETA_CONFIG.DEFAULT_CITY_SPEED_KMH;

    if (
        speedMps === null ||
        speedMps === undefined ||
        !Number.isFinite(speedMps) ||
        speedMps < ETA_CONFIG.MIN_SENSOR_SPEED_MPS ||
        speedMps > ETA_CONFIG.MAX_SENSOR_SPEED_MPS
    ) {
        return defaultKmh;
    }

    const sensorKmh = speedMps * 3.6;
    const blended =
        ETA_CONFIG.SENSOR_SPEED_WEIGHT * sensorKmh +
        (1 - ETA_CONFIG.SENSOR_SPEED_WEIGHT) * defaultKmh;

    return Math.max(ETA_CONFIG.MIN_EFFECTIVE_SPEED_KMH, blended);
}

export const haversineEtaProvider: RoutingEtaProvider = {
    async estimate(
        from: Coordinates,
        to: Coordinates,
        context: EtaContext
    ): Promise<EtaResult> {
        const now = context.now ?? new Date();

        if (context.phase === "COMPLETED") {
            return {
                phase: "COMPLETED",
                minutes: 0,
                distanceKm: 0,
                estimatedArrivalAt: now.toISOString(),
                source: "HAVERSINE_ESTIMATE",
                computedAt: now.toISOString()
            };
        }

        const straightLineKm = haversineDistanceKm(from, to);
        const roadDistanceKm = straightLineKm * ETA_CONFIG.URBAN_ROAD_FACTOR;
        const speedKmh = computeEffectiveSpeedKmh(context.speedMps);

        let bufferMinutes = 0;
        if (context.phase === "TO_RESTAURANT") {
            bufferMinutes = ETA_CONFIG.PICKUP_HANDOVER_BUFFER_MIN;
        } else if (roadDistanceKm > ETA_CONFIG.DROPOFF_BUFFER_MIN_DISTANCE_KM) {
            bufferMinutes = ETA_CONFIG.DROPOFF_BUFFER_MIN;
        }

        const rawMinutes = (roadDistanceKm / speedKmh) * 60 + bufferMinutes;
        const minutes = Math.max(1, Math.ceil(rawMinutes));
        const estimatedArrivalAt = new Date(now.getTime() + minutes * 60_000).toISOString();

        return {
            phase: context.phase,
            minutes,
            distanceKm: Number(roadDistanceKm.toFixed(2)),
            estimatedArrivalAt,
            source: "HAVERSINE_ESTIMATE",
            computedAt: now.toISOString()
        };
    }
};

let activeEtaProvider: RoutingEtaProvider = haversineEtaProvider;

export function setRoutingEtaProvider(provider: RoutingEtaProvider): void {
    activeEtaProvider = provider;
}

export function getRoutingEtaProvider(): RoutingEtaProvider {
    return activeEtaProvider;
}

export interface ComputeDeliveryEtaInput {
    deliveryStatus: DeliveryStatus | null;
    riderLocation: Coordinates | null;
    riderSpeedMps?: number | null;
    restaurantLocation: Coordinates | null;
    destinationLocation: Coordinates | null;
    now?: Date;
}

export async function computeDeliveryEta(
    input: ComputeDeliveryEtaInput
): Promise<EtaResult | null> {
    const now = input.now ?? new Date();

    if (input.deliveryStatus === DeliveryStatus.DELIVERED) {
        return {
            phase: "COMPLETED",
            minutes: 0,
            distanceKm: 0,
            estimatedArrivalAt: now.toISOString(),
            source: "HAVERSINE_ESTIMATE",
            computedAt: now.toISOString()
        };
    }

    if (
        !input.deliveryStatus ||
        input.deliveryStatus === DeliveryStatus.CANCELLED
    ) {
        return null;
    }

    if (input.deliveryStatus === DeliveryStatus.ASSIGNED) {
        if (!input.riderLocation || !input.restaurantLocation) {
            return null;
        }
        return activeEtaProvider.estimate(
            input.riderLocation,
            input.restaurantLocation,
            {
                phase: "TO_RESTAURANT",
                speedMps: input.riderSpeedMps,
                now
            }
        );
    }

    if (input.deliveryStatus === DeliveryStatus.ARRIVED_AT_RESTAURANT) {
        if (!input.restaurantLocation || !input.destinationLocation) {
            return null;
        }
        const base = await activeEtaProvider.estimate(
            input.restaurantLocation,
            input.destinationLocation,
            {
                phase: "TO_CUSTOMER",
                speedMps: null,
                now
            }
        );
        const totalMinutes = base.minutes + ETA_CONFIG.RESTAURANT_WAIT_BUFFER_MIN;
        return {
            ...base,
            minutes: totalMinutes,
            estimatedArrivalAt: new Date(
                now.getTime() + totalMinutes * 60_000
            ).toISOString()
        };
    }

    // PICKED_UP -> en route to customer
    const origin = input.riderLocation ?? input.restaurantLocation;
    if (!origin || !input.destinationLocation) {
        return null;
    }

    return activeEtaProvider.estimate(origin, input.destinationLocation, {
        phase: "TO_CUSTOMER",
        speedMps: input.riderSpeedMps,
        now
    });
}
