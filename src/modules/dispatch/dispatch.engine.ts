import { DeliveryOfferStatus, OrderStatus } from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { logger } from "../../config/logger.js";
import { AppError } from "../../shared/errors/app-error.js";
import { ORDER_ERROR_CODES } from "../orders/order.constants.js";
import { RIDER_ERROR_CODES } from "../riders/rider.constants.js";
import {
    filterActiveRiders,
    filterAvailableRiders,
    filterRidersByCapacity,
    findNearByRiders
} from "./dispatch.service.js";
import {
    fetchActiveRoutesForRiders,
    rankCandidatesWithBatching
} from "./batching.service.js";
import { computeZoneSurge } from "./surge.service.js";
import { createDeliveryOffer } from "./delivery-offer.service.js";
import { DISPATCH_ERROR_CODES } from "./dispatch.constants.js";
import type {
    Coordinates,
    DispatchOrderResult,
    DispatchSkipReason,
    EligibleRider
} from "./dispatch.types.js";

const RETRYABLE_CANDIDATE_ERROR_CODES = new Set<string>([
    DISPATCH_ERROR_CODES.RIDER_CAPACITY_EXCEEDED,
    DISPATCH_ERROR_CODES.NO_ELIGIBLE_RIDERS,
    RIDER_ERROR_CODES.RIDER_NOT_ONLINE,
    RIDER_ERROR_CODES.RIDER_PROFILE_NOT_FOUND
]);

function mapOrderLevelRaceError(code: string): DispatchSkipReason | null {
    switch (code) {
        case DISPATCH_ERROR_CODES.DUPLICATE_ACTIVE_OFFER:
            return "PENDING_OFFER_EXISTS";
        case DISPATCH_ERROR_CODES.ORDER_ALREADY_ASSIGNED:
            return "ORDER_ALREADY_ASSIGNED";
        case DISPATCH_ERROR_CODES.ORDER_NOT_ELIGIBLE_FOR_DISPATCH:
            return "ORDER_NOT_READY";
        case ORDER_ERROR_CODES.ORDER_NOT_FOUND:
            return "ORDER_NOT_FOUND";
        default:
            return null;
    }
}

export async function findCandidateRidersForOrder(
    orderId: string,
    coordinates: Coordinates,
    options?: {
        radiusKm?: number;
        dropoff?: Coordinates | null;
        extraBatchDetourKm?: number;
    }
): Promise<EligibleRider[]> {
    const nearbyRiders = options?.radiusKm
        ? await findNearByRiders(coordinates, options.radiusKm)
        : await findNearByRiders(coordinates);
    if (nearbyRiders.length === 0) {
        return [];
    }

    const activeRiders = await filterActiveRiders(nearbyRiders);
    if (activeRiders.length === 0) {
        return [];
    }

    const availableRiders = await filterAvailableRiders(activeRiders);
    if (availableRiders.length === 0) {
        return [];
    }

    const eligibleRiders = await filterRidersByCapacity(availableRiders);
    if (eligibleRiders.length === 0) {
        return [];
    }

    const previousOffers = await prisma.deliveryOffer.findMany({
        where: { orderId },
        select: { riderId: true }
    });

    const excludedRiderUserIds = new Set(previousOffers.map((offer) => offer.riderId));
    const candidates = eligibleRiders.filter(
        (rider) => !excludedRiderUserIds.has(rider.userId)
    );

    if (candidates.length === 0) {
        return [];
    }

    // Apply route-aware 2-order batching for riders who already hold an active order.
    const busyRiderUserIds = candidates
        .filter((rider) => rider.activeOrderCount > 0)
        .map((rider) => rider.userId);

    let orderedCandidates = candidates;
    if (busyRiderUserIds.length > 0) {
        const activeRoutes = await fetchActiveRoutesForRiders(busyRiderUserIds);
        if (activeRoutes.size > 0) {
            const ranked = rankCandidatesWithBatching({
                candidates,
                newOrderId: orderId,
                newPickup: coordinates,
                newDropoff: options?.dropoff ?? null,
                activeRoutesByUserId: activeRoutes,
                extraDetourKm: options?.extraBatchDetourKm ?? 0
            });
            // Keep compatible route-scored order; if none pass strict detour caps
            // (all candidates busy with incompatible routes), fall back to distance order.
            orderedCandidates = ranked.length > 0 ? ranked : candidates;
        }
    }

    logger.debug(
        {
            orderId,
            eligibleCount: eligibleRiders.length,
            excludedCount: eligibleRiders.length - candidates.length,
            candidateCount: orderedCandidates.length
        },
        "Selected candidate riders for order dispatch"
    );

    return orderedCandidates;
}

export async function dispatchOrder(orderId: string): Promise<DispatchOrderResult> {
    const order = await prisma.order.findUnique({
        where: { id: orderId },
        select: {
            id: true,
            status: true,
            riderId: true,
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

    if (!order) {
        logger.debug({ orderId }, "Skipping dispatch: order not found");
        return { dispatched: false, reason: "ORDER_NOT_FOUND" };
    }

    if (order.status !== OrderStatus.READY_FOR_PICKUP) {
        logger.debug(
            { orderId, status: order.status },
            "Skipping dispatch: order is not READY_FOR_PICKUP"
        );
        return { dispatched: false, reason: "ORDER_NOT_READY" };
    }

    if (order.riderId !== null) {
        logger.debug(
            { orderId, riderId: order.riderId },
            "Skipping dispatch: order already has an assigned rider"
        );
        return { dispatched: false, reason: "ORDER_ALREADY_ASSIGNED" };
    }

    const { latitude, longitude } = order.restaurant;
    if (latitude === null || longitude === null) {
        logger.error(
            { orderId },
            "Cannot dispatch order: restaurant is missing latitude/longitude coordinates"
        );
        return { dispatched: false, reason: "MISSING_RESTAURANT_COORDINATES" };
    }

    // Overdue PENDING offers are intentionally ignored here; createDeliveryOffer expires them inside its tx.
    const activePendingOffer = await prisma.deliveryOffer.findFirst({
        where: {
            orderId,
            status: DeliveryOfferStatus.PENDING,
            expiresAt: { gt: new Date() }
        },
        select: { id: true }
    });

    if (activePendingOffer) {
        logger.debug(
            { orderId, offerId: activePendingOffer.id },
            "Skipping dispatch: active pending offer already exists"
        );
        return { dispatched: false, reason: "PENDING_OFFER_EXISTS" };
    }

    const pickup: Coordinates = { latitude, longitude };
    const dropoff: Coordinates | null =
        order.deliveryLatitude !== null &&
        order.deliveryLatitude !== undefined &&
        order.deliveryLongitude !== null &&
        order.deliveryLongitude !== undefined
            ? {
                  latitude: order.deliveryLatitude,
                  longitude: order.deliveryLongitude
              }
            : null;

    const surge = await computeZoneSurge(pickup);
    const candidates = await findCandidateRidersForOrder(orderId, pickup, {
        radiusKm:
            surge.level === "NORMAL" ? undefined : surge.recommendedRadiusKm,
        dropoff,
        extraBatchDetourKm: surge.extraBatchDetourKm
    });

    if (candidates.length === 0) {
        logger.info(
            { orderId },
            "No eligible riders found for order dispatch; order remains READY_FOR_PICKUP"
        );
        return { dispatched: false, reason: "NO_ELIGIBLE_RIDERS" };
    }

    for (const candidate of candidates) {
        try {
            const offer = await createDeliveryOffer({
                orderId,
                riderId: candidate.userId
            });

            logger.info(
                {
                    orderId,
                    offerId: offer.id,
                    riderId: candidate.userId,
                    distanceKm: candidate.distanceKm,
                    batched: candidate.activeOrderCount > 0,
                    surgeLevel: surge.level,
                    surgeMultiplier: surge.multiplier,
                    searchRadiusKm: surge.recommendedRadiusKm
                },
                "Dispatched delivery offer to nearest eligible rider"
            );

            return { dispatched: true, offer };
        } catch (error) {
            if (error instanceof AppError) {
                const orderRaceReason = mapOrderLevelRaceError(error.code);
                if (orderRaceReason) {
                    logger.debug(
                        { orderId, reason: orderRaceReason, code: error.code },
                        "Dispatch stopped due to concurrent order/offer change"
                    );
                    return { dispatched: false, reason: orderRaceReason };
                }

                if (RETRYABLE_CANDIDATE_ERROR_CODES.has(error.code)) {
                    logger.warn(
                        {
                            orderId,
                            riderId: candidate.userId,
                            code: error.code
                        },
                        "Candidate rider became ineligible during offer creation; trying next candidate"
                    );
                    continue;
                }
            }

            throw error;
        }
    }

    logger.info(
        { orderId, triedCount: candidates.length },
        "All candidate riders became ineligible during dispatch; order remains READY_FOR_PICKUP"
    );

    return { dispatched: false, reason: "NO_ELIGIBLE_RIDERS" };
}
