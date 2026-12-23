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