import { DeliveryOfferStatus, DeliveryStatus, OrderStatus } from "../../../generated/prisma/enums.js";
import { prisma } from "../../../config/database.js";
import { computeDeliveryEta } from "../../tracking/eta.service.js";
import { buildTrackingSnapshot } from "../../tracking/tracking.service.js";
import { TERMINAL_ORDER_STATUS_SET } from "../support.constants.js";
import type { ToolExecutionContext, ToolExecutionOutput } from "./support.tools.js";

function toFirstName(fullName: string): string {
    const trimmed = fullName.trim();
    if (!trimmed) return "Rider";
    return trimmed.split(/\s+/)[0] ?? trimmed;
}

export async function getDeliveryStatusTool(
    context: ToolExecutionContext
): Promise<ToolExecutionOutput> {
    const order = await prisma.order.findFirst({
        where: {
            id: context.orderId,
            customerId: context.customerId
        },
        select: {
            id: true,
            status: true,
            riderId: true,
            deliveryOffers: {
                select: {
                    status: true
                }
            }
        }
    });

    if (!order) {
        return {
            sources: [],
            unavailableData: ["delivery_status"],
            data: {
                available: false,
                reason: "ORDER_NOT_FOUND"
            }
        };
    }

    const offerSummary = {
        total: order.deliveryOffers.length,
        pending: order.deliveryOffers.filter((o) => o.status === DeliveryOfferStatus.PENDING).length,
        accepted: order.deliveryOffers.filter((o) => o.status === DeliveryOfferStatus.ACCEPTED).length,
        rejected: order.deliveryOffers.filter((o) => o.status === DeliveryOfferStatus.REJECTED).length,
        expired: order.deliveryOffers.filter((o) => o.status === DeliveryOfferStatus.EXPIRED).length,
        cancelled: order.deliveryOffers.filter((o) => o.status === DeliveryOfferStatus.CANCELLED).length
    };

    const snapshot = await buildTrackingSnapshot(order.id);
    if (!snapshot) {
        return {
            sources: ["delivery_status"],
            unavailableData: ["tracking_snapshot"],
            data: {
                available: true,
                orderId: order.id,
                orderStatus: order.status,
                hasRiderAssigned: Boolean(order.riderId),
                deliveryStatus: null,
                offerSummary,
                riderLocationStatus: "UNAVAILABLE"
            }
        };
    }

    const isTerminal = TERMINAL_ORDER_STATUS_SET.has(snapshot.orderStatus);
    const location = snapshot.rider?.location ?? null;
    const sources: ToolExecutionOutput["sources"] = ["delivery_status"];
    const unavailableData: string[] = [];

    let riderLocationStatus: "FRESH" | "STALE" | "UNAVAILABLE" | "NOT_APPLICABLE_TERMINAL";
    let safeLocation: {
        latitude: number;
        longitude: number;
        updatedAt: string;
    } | null = null;

    if (isTerminal) {
        riderLocationStatus = "NOT_APPLICABLE_TERMINAL";
    } else if (!snapshot.delivery || !location) {
        riderLocationStatus = "UNAVAILABLE";
        if (snapshot.delivery) {
            unavailableData.push("rider_location");
        }
    } else if (location.isStale) {
        // Critical: never expose stale coordinates as the rider's current location.
        riderLocationStatus = "STALE";
        unavailableData.push("rider_location_stale");
    } else {
        riderLocationStatus = "FRESH";
        sources.push("rider_location");
        safeLocation = {
            latitude: location.latitude,
            longitude: location.longitude,
            updatedAt: location.updatedAt
        };
    }

    return {
        sources,
        unavailableData,
        data: {
            available: true,
            orderId: order.id,
            orderStatus: snapshot.orderStatus,
            hasRiderAssigned: Boolean(snapshot.delivery || order.riderId),
            deliveryStatus: snapshot.delivery?.status ?? null,
            offerSummary,
            assignedAt: snapshot.delivery?.assignedAt ?? null,
            arrivedAtRestaurantAt: snapshot.delivery?.arrivedAtRestaurantAt ?? null,
            pickedUpAt: snapshot.delivery?.pickedUpAt ?? null,
            deliveredAt: snapshot.delivery?.deliveredAt ?? null,
            cancelledAt: snapshot.delivery?.cancelledAt ?? null,
            rider: snapshot.rider
                ? {
                      firstName: toFirstName(snapshot.rider.name),
                      vehicleModel: snapshot.rider.vehicleModel
                  }
                : null,
            riderLocationStatus,
            lastLocationUpdatedAt: !isTerminal && location ? location.updatedAt : null,
            currentLocation: safeLocation
        }
    };
}

export async function getDeliveryEtaTool(
    context: ToolExecutionContext
): Promise<ToolExecutionOutput> {
    const order = await prisma.order.findFirst({
        where: {
            id: context.orderId,
            customerId: context.customerId
        },
        select: {
            id: true,
            status: true
        }
    });

    if (!order) {
        return {
            sources: [],
            unavailableData: ["delivery_eta"],
            data: {
                available: false,
                reason: "ORDER_NOT_FOUND"
            }
        };
    }

    if (order.status === OrderStatus.CANCELLED || order.status === OrderStatus.REJECTED) {
        return {
            sources: ["delivery_eta"],
            unavailableData: ["delivery_eta"],
            data: {
                available: false,
                reason: "ORDER_CANCELLED_OR_REJECTED",
                orderStatus: order.status
            }
        };
    }

    const snapshot = await buildTrackingSnapshot(order.id);
    if (!snapshot) {
        return {
            sources: ["delivery_eta"],
            unavailableData: ["delivery_eta"],
            data: {
                available: false,
                reason: "TRACKING_UNAVAILABLE"
            }
        };
    }

    if (!snapshot.delivery) {
        return {
            sources: ["delivery_eta"],
            unavailableData: ["delivery_eta"],
            data: {
                available: false,
                reason: "DELIVERY_NOT_ASSIGNED",
                orderStatus: snapshot.orderStatus
            }
        };
    }

    if (snapshot.delivery.status === DeliveryStatus.DELIVERED || snapshot.orderStatus === OrderStatus.DELIVERED) {
        return {
            sources: ["delivery_eta"],
            unavailableData: [],
            data: {
                available: true,
                phase: "COMPLETED",
                etaMinutes: 0,
                distanceRemainingKm: 0,
                deliveredAt: snapshot.delivery.deliveredAt
            }
        };
    }

    if (snapshot.delivery.status === DeliveryStatus.CANCELLED) {
        return {
            sources: ["delivery_eta"],
            unavailableData: ["delivery_eta"],
            data: {
                available: false,
                reason: "DELIVERY_CANCELLED"
            }
        };
    }

    const riderLocation = snapshot.rider?.location ?? null;
    const isFreshRiderLocation = riderLocation !== null && !riderLocation.isStale;

    // For active movement phases that depend on rider GPS, refuse to report ETA from stale coordinates.
    if (
        (snapshot.delivery.status === DeliveryStatus.ASSIGNED ||
            snapshot.delivery.status === DeliveryStatus.PICKED_UP) &&
        !isFreshRiderLocation
    ) {
        return {
            sources: ["delivery_eta"],
            unavailableData: [
                riderLocation?.isStale ? "delivery_eta_stale_location" : "delivery_eta_missing_location"
            ],
            data: {
                available: false,
                reason: riderLocation?.isStale
                    ? "STALE_RIDER_LOCATION"
                    : "MISSING_RIDER_LOCATION",
                deliveryStatus: snapshot.delivery.status,
                lastLocationUpdatedAt: riderLocation?.updatedAt ?? null
            }
        };
    }

    const restaurantLocation =
        snapshot.restaurant.latitude !== null && snapshot.restaurant.longitude !== null
            ? {
                  latitude: snapshot.restaurant.latitude,
                  longitude: snapshot.restaurant.longitude
              }
            : null;

    const destinationLocation =
        snapshot.destination.latitude !== null && snapshot.destination.longitude !== null
            ? {
                  latitude: snapshot.destination.latitude,
                  longitude: snapshot.destination.longitude
              }
            : null;

    const eta = await computeDeliveryEta({
        deliveryStatus: snapshot.delivery.status,
        riderLocation: isFreshRiderLocation
            ? {
                  latitude: riderLocation.latitude,
                  longitude: riderLocation.longitude
              }
            : null,
        riderSpeedMps: isFreshRiderLocation ? riderLocation.speedMps : null,
        restaurantLocation,
        destinationLocation
    });

    if (!eta) {
        return {
            sources: ["delivery_eta"],
            unavailableData: ["delivery_eta_missing_coordinates"],
            data: {
                available: false,
                reason: "MISSING_COORDINATES",
                deliveryStatus: snapshot.delivery.status
            }
        };
    }

    return {
        sources: ["delivery_eta"],
        unavailableData: [],
        data: {
            available: true,
            phase: eta.phase,
            etaMinutes: eta.minutes,
            distanceRemainingKm: eta.distanceKm,
            estimatedArrivalAt: eta.estimatedArrivalAt,
            source: eta.source,
            computedAt: eta.computedAt
        }
    };
}
