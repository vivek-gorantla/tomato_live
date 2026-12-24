import type { RiderActor } from "../riders/rider.types.js";

export interface Coordinates {
    latitude: number;
    longitude: number;
}

export interface NearByRider {
    riderId: string;
    distanceKm: number;
}

export interface EligibleRider extends NearByRider {
    userId: string;
    activeOrderCount: number;
    availableCapacity: number;
}

export interface CreateDeliveryOfferInput {
    orderId: string;
    riderId: string;
}

export interface DeliveryOfferResult {
    id: string;
    orderId: string;
    riderId: string;
    status: "PENDING";
    expiresAt: Date;
}

export interface AcceptDeliveryOfferInput {
    offerId: string;
    actor: RiderActor;
}

export interface AcceptDeliveryOfferResult {
    offer: {
        id: string;
        orderId: string;
        riderId: string;
        status: "ACCEPTED";
        respondedAt: Date;
    };
    order: {
        id: string;
        status: "READY_FOR_PICKUP";
        riderId: string;
    };
}

export interface RejectDeliveryOfferInput {
    offerId: string;
    actor: RiderActor;
}

export interface RejectDeliveryOfferResult {
    offer: {
        id: string;
        orderId: string;
        riderId: string;
        status: "REJECTED";
        respondedAt: Date;
    };
}

export type ExpireDeliveryOfferResult =
    | { expired: false }
    | { expired: true; orderId: string };

export type DispatchSkipReason =
    | "ORDER_NOT_FOUND"
    | "ORDER_NOT_READY"
    | "ORDER_ALREADY_ASSIGNED"
    | "MISSING_RESTAURANT_COORDINATES"
    | "PENDING_OFFER_EXISTS"
    | "NO_ELIGIBLE_RIDERS";

export type DispatchOrderResult =
    | { dispatched: true; offer: DeliveryOfferResult }
    | { dispatched: false; reason: DispatchSkipReason };