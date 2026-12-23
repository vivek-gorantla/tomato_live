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