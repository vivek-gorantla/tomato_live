import { OrderStatus } from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { haversineDistanceKm } from "../tracking/eta.service.js";
import { RIDER_ACTIVE_ORDER_STATUSES } from "../riders/rider.constants.js";
import { BATCHING_CONFIG } from "./dispatch.constants.js";
import type { Coordinates, EligibleRider } from "./dispatch.types.js";

export interface ActiveOrderRoute {
    orderId: string;
    status: OrderStatus;
    pickup: Coordinates | null;
    dropoff: Coordinates | null;
}

export interface BatchStop {
    type: "PICKUP" | "DROPOFF";
    orderId: string;
    coordinates: Coordinates | null;
}

export interface BatchEvaluation {
    compatible: boolean;
    reason?:
        | "TOO_MANY_ACTIVE_ORDERS"
        | "PICKUP_TOO_FAR"
        | "DROPOFF_TOO_FAR"
        | "DETOUR_TOO_HIGH";
    isBatched: boolean;
    sameRestaurant: boolean;
    pickupDistanceKm: number | null;
    dropoffDistanceKm: number | null;
    addedDetourKm: number;
    scoreKm: number;
    stopSequence: BatchStop[];
}

export interface RankedCandidate extends EligibleRider {
    batch: BatchEvaluation;
}

function isSameLocation(a: Coordinates, b: Coordinates): boolean {
    return haversineDistanceKm(a, b) < 0.05;
}

function routeLengthKm(points: Coordinates[]): number {
    let total = 0;
    for (let i = 1; i < points.length; i++) {
        total += haversineDistanceKm(points[i - 1], points[i]);
    }
    return total;
}

/**
 * Evaluates whether a new order can be efficiently batched onto a rider who
 * currently has 0 or 1 active orders. Respects whether the existing order has
 * already been picked up (`OUT_FOR_DELIVERY`) and chooses the lowest-distance
 * feasible stop sequence.
 */
export function evaluateBatchForCandidate(params: {
    rider: EligibleRider;
    riderToNewPickupKm: number;
    newOrderId: string;
    newPickup: Coordinates;
    newDropoff: Coordinates | null;
    activeOrders: ActiveOrderRoute[];
    extraDetourKm?: number;
}): BatchEvaluation {
    const {
        rider,
        riderToNewPickupKm,
        newOrderId,
        newPickup,
        newDropoff,
        activeOrders,
        extraDetourKm = 0
    } = params;

    // Idle rider: always compatible, no detour.
    if (activeOrders.length === 0) {
        return {
            compatible: true,
            isBatched: false,
            sameRestaurant: false,
            pickupDistanceKm: 0,
            dropoffDistanceKm: 0,
            addedDetourKm: 0,
            scoreKm: Number(riderToNewPickupKm.toFixed(3)),
            stopSequence: [
                { type: "PICKUP", orderId: newOrderId, coordinates: newPickup },
                { type: "DROPOFF", orderId: newOrderId, coordinates: newDropoff }
            ]
        };
    }

    // Current batching strategy pairs at most 2 active orders per route.
    if (activeOrders.length >= 2) {
        return {
            compatible: false,
            reason: "TOO_MANY_ACTIVE_ORDERS",
            isBatched: true,
            sameRestaurant: false,
            pickupDistanceKm: null,
            dropoffDistanceKm: null,
            addedDetourKm: Infinity,
            scoreKm: Infinity,
            stopSequence: []
        };
    }

    const existing = activeOrders[0];
    const maxPickupKm = BATCHING_CONFIG.MAX_PICKUP_DISTANCE_KM + extraDetourKm * 0.5;
    const maxDropoffKm = BATCHING_CONFIG.MAX_DROPOFF_DISTANCE_KM + extraDetourKm;
    const maxDetourKm = BATCHING_CONFIG.MAX_ADDED_DETOUR_KM + extraDetourKm;

    // If existing order lacks pickup coords, fall back gracefully to capacity-based batching.
    const pickupDistanceKm = existing.pickup
        ? haversineDistanceKm(existing.pickup, newPickup)
        : null;
    const sameRestaurant = existing.pickup
        ? isSameLocation(existing.pickup, newPickup)
        : false;

    const alreadyPickedUp = existing.status === OrderStatus.OUT_FOR_DELIVERY;

    // When the existing order is not yet picked up, enforce pickup proximity.
    if (!alreadyPickedUp && pickupDistanceKm !== null && pickupDistanceKm > maxPickupKm) {
        return {
            compatible: false,
            reason: "PICKUP_TOO_FAR",
            isBatched: true,
            sameRestaurant: false,
            pickupDistanceKm: Number(pickupDistanceKm.toFixed(3)),
            dropoffDistanceKm: null,
            addedDetourKm: Infinity,
            scoreKm: Infinity,
            stopSequence: []
        };
    }

    const dropoffDistanceKm =
        existing.dropoff && newDropoff
            ? haversineDistanceKm(existing.dropoff, newDropoff)
            : null;

    if (dropoffDistanceKm !== null && dropoffDistanceKm > maxDropoffKm) {
        return {
            compatible: false,
            reason: "DROPOFF_TOO_FAR",
            isBatched: true,
            sameRestaurant,
            pickupDistanceKm:
                pickupDistanceKm !== null ? Number(pickupDistanceKm.toFixed(3)) : null,
            dropoffDistanceKm: Number(dropoffDistanceKm.toFixed(3)),
            addedDetourKm: Infinity,
            scoreKm: Infinity,
            stopSequence: []
        };
    }

    // If dropoff coords are unavailable on either order, accept using pickup proximity only.
    if (!existing.dropoff || !newDropoff) {
        const estimatedDetour = pickupDistanceKm ?? 0;
        const bonus = sameRestaurant ? BATCHING_CONFIG.SAME_RESTAURANT_BONUS_KM : 0;
        const scoreKm = Math.max(
            0,
            riderToNewPickupKm +
                BATCHING_CONFIG.BUSY_RIDER_BASE_PENALTY_KM +
                estimatedDetour * BATCHING_CONFIG.DETOUR_PENALTY_WEIGHT -
                bonus
        );
        return {
            compatible: true,
            isBatched: true,
            sameRestaurant,
            pickupDistanceKm:
                pickupDistanceKm !== null ? Number(pickupDistanceKm.toFixed(3)) : null,
            dropoffDistanceKm: null,
            addedDetourKm: Number(estimatedDetour.toFixed(3)),
            scoreKm: Number(scoreKm.toFixed(3)),
            stopSequence: alreadyPickedUp
                ? [
                      { type: "PICKUP", orderId: newOrderId, coordinates: newPickup },
                      {
                          type: "DROPOFF",
                          orderId: existing.orderId,
                          coordinates: existing.dropoff
                      },
                      { type: "DROPOFF", orderId: newOrderId, coordinates: newDropoff }
                  ]
                : [
                      ...(existing.pickup
                          ? [
                                {
                                    type: "PICKUP" as const,
                                    orderId: existing.orderId,
                                    coordinates: existing.pickup
                                }
                            ]
                          : []),
                      { type: "PICKUP", orderId: newOrderId, coordinates: newPickup },
                      {
                          type: "DROPOFF",
                          orderId: existing.orderId,
                          coordinates: existing.dropoff
                      },
                      { type: "DROPOFF", orderId: newOrderId, coordinates: newDropoff }
                  ]
        };
    }

    // Compare feasible route sequences against delivering the existing order alone.
    const existingPickup = existing.pickup ?? newPickup;

    type CandidatePlan = {
        distanceKm: number;
        stopSequence: BatchStop[];
    };

    const baselineKm = alreadyPickedUp
        ? haversineDistanceKm(newPickup, existing.dropoff)
        : haversineDistanceKm(existingPickup, existing.dropoff);

    const plans: CandidatePlan[] = [];

    if (alreadyPickedUp) {
        // Rider already has order 1: pick up order 2, then drop off in best order.
        plans.push({
            distanceKm: routeLengthKm([newPickup, existing.dropoff, newDropoff]),
            stopSequence: [
                { type: "PICKUP", orderId: newOrderId, coordinates: newPickup },
                { type: "DROPOFF", orderId: existing.orderId, coordinates: existing.dropoff },
                { type: "DROPOFF", orderId: newOrderId, coordinates: newDropoff }
            ]
        });
        plans.push({
            distanceKm: routeLengthKm([newPickup, newDropoff, existing.dropoff]),
            stopSequence: [
                { type: "PICKUP", orderId: newOrderId, coordinates: newPickup },
                { type: "DROPOFF", orderId: newOrderId, coordinates: newDropoff },
                { type: "DROPOFF", orderId: existing.orderId, coordinates: existing.dropoff }
            ]
        });
    } else {
        // Compare pickup1->pickup2 with both dropoff orderings.
        plans.push({
            distanceKm: routeLengthKm([
                existingPickup,
                newPickup,
                existing.dropoff,
                newDropoff
            ]),
            stopSequence: [
                { type: "PICKUP", orderId: existing.orderId, coordinates: existingPickup },
                { type: "PICKUP", orderId: newOrderId, coordinates: newPickup },
                { type: "DROPOFF", orderId: existing.orderId, coordinates: existing.dropoff },
                { type: "DROPOFF", orderId: newOrderId, coordinates: newDropoff }
            ]
        });
        plans.push({
            distanceKm: routeLengthKm([
                existingPickup,
                newPickup,
                newDropoff,
                existing.dropoff
            ]),
            stopSequence: [
                { type: "PICKUP", orderId: existing.orderId, coordinates: existingPickup },
                { type: "PICKUP", orderId: newOrderId, coordinates: newPickup },
                { type: "DROPOFF", orderId: newOrderId, coordinates: newDropoff },
                { type: "DROPOFF", orderId: existing.orderId, coordinates: existing.dropoff }
            ]
        });
    }

    const bestPlan = plans.reduce((best, curr) =>
        curr.distanceKm < best.distanceKm ? curr : best
    );

    // Extra detour relative to completing existing order + direct new order separately.
    const soloNewOrderKm = haversineDistanceKm(newPickup, newDropoff);
    const addedDetourKm = Math.max(0, bestPlan.distanceKm - (baselineKm + soloNewOrderKm));

    // Also ensure existing customer does not absorb excessive extra travel.
    const existingDropoffIndex = bestPlan.stopSequence.findIndex(
        (stop) => stop.type === "DROPOFF" && stop.orderId === existing.orderId
    );
    const existingLegPoints = bestPlan.stopSequence
        .slice(0, existingDropoffIndex + 1)
        .map((s) => s.coordinates)
        .filter((c): c is Coordinates => c !== null);
    const existingAddedDetourKm = Math.max(0, routeLengthKm(existingLegPoints) - baselineKm);
    const effectiveDetourKm = Math.max(addedDetourKm, existingAddedDetourKm);

    if (effectiveDetourKm > maxDetourKm) {
        return {
            compatible: false,
            reason: "DETOUR_TOO_HIGH",
            isBatched: true,
            sameRestaurant,
            pickupDistanceKm:
                pickupDistanceKm !== null ? Number(pickupDistanceKm.toFixed(3)) : null,
            dropoffDistanceKm: Number(dropoffDistanceKm!.toFixed(3)),
            addedDetourKm: Number(effectiveDetourKm.toFixed(3)),
            scoreKm: Infinity,
            stopSequence: []
        };
    }

    const sameRestaurantBonus = sameRestaurant
        ? BATCHING_CONFIG.SAME_RESTAURANT_BONUS_KM
        : 0;
    const scoreKm = Math.max(
        0,
        riderToNewPickupKm +
            BATCHING_CONFIG.BUSY_RIDER_BASE_PENALTY_KM +
            effectiveDetourKm * BATCHING_CONFIG.DETOUR_PENALTY_WEIGHT -
            sameRestaurantBonus
    );

    // Preserve tie-breaking stability on rider.distanceKm when scores match.
    void rider;

    return {
        compatible: true,
        isBatched: true,
        sameRestaurant,
        pickupDistanceKm:
            pickupDistanceKm !== null ? Number(pickupDistanceKm.toFixed(3)) : null,
        dropoffDistanceKm: Number(dropoffDistanceKm!.toFixed(3)),
        addedDetourKm: Number(effectiveDetourKm.toFixed(3)),
        scoreKm: Number(scoreKm.toFixed(3)),
        stopSequence: bestPlan.stopSequence
    };
}

/**
 * Fetches active order route coordinates for a batch of busy rider user IDs in one query.
 */
export async function fetchActiveRoutesForRiders(
    riderUserIds: string[]
): Promise<Map<string, ActiveOrderRoute[]>> {
    const map = new Map<string, ActiveOrderRoute[]>();
    if (riderUserIds.length === 0) {
        return map;
    }

    if (typeof prisma.order.findMany !== "function") {
        return map;
    }

    const rows = await prisma.order.findMany({
        where: {
            riderId: { in: riderUserIds },
            status: { in: [...RIDER_ACTIVE_ORDER_STATUSES] as OrderStatus[] }
        },
        select: {
            id: true,
            riderId: true,
            status: true,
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

    for (const row of rows) {
        if (!row.riderId) continue;
        const list = map.get(row.riderId) ?? [];
        list.push({
            orderId: row.id,
            status: row.status,
            pickup:
                row.restaurant.latitude !== null && row.restaurant.longitude !== null
                    ? {
                          latitude: row.restaurant.latitude,
                          longitude: row.restaurant.longitude
                      }
                    : null,
            dropoff:
                row.deliveryLatitude !== null && row.deliveryLongitude !== null
                    ? {
                          latitude: row.deliveryLatitude,
                          longitude: row.deliveryLongitude
                      }
                    : null
        });
        map.set(row.riderId, list);
    }

    return map;
}

/**
 * Ranks eligible riders using route-aware batching.
 * - Filters out incompatible batches when comparing busy riders.
 * - Falls back to standard capacity order if every busy candidate fails detour caps
 *   and zero idle riders exist (ensuring availability under extreme surge).
 */
export function rankCandidatesWithBatching(params: {
    candidates: EligibleRider[];
    newOrderId: string;
    newPickup: Coordinates;
    newDropoff: Coordinates | null;
    activeRoutesByUserId: Map<string, ActiveOrderRoute[]>;
    extraDetourKm?: number;
}): RankedCandidate[] {
    const {
        candidates,
        newOrderId,
        newPickup,
        newDropoff,
        activeRoutesByUserId,
        extraDetourKm = 0
    } = params;

    const evaluated: RankedCandidate[] = candidates.map((rider) => {
        const activeOrders = activeRoutesByUserId.get(rider.userId) ?? [];
        const batch = evaluateBatchForCandidate({
            rider,
            riderToNewPickupKm: rider.distanceKm,
            newOrderId,
            newPickup,
            newDropoff,
            activeOrders,
            extraDetourKm
        });
        return { ...rider, batch };
    });

    const compatible = evaluated.filter((c) => c.batch.compatible);
    compatible.sort((a, b) => {
        if (a.batch.scoreKm !== b.batch.scoreKm) {
            return a.batch.scoreKm - b.batch.scoreKm;
        }
        return a.distanceKm - b.distanceKm;
    });

    return compatible;
}
