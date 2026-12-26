import type { RiderStatus, Role } from "../../generated/prisma/enums.js";

export interface RiderActor {
    id: string;
    role: Role;
}

export interface RiderProfile {
    id: string;
    userId: string;
    licenceNumber: string;
    vehicleModel: string;
    vehicleRegistration: string | null;
    capacity: number;
    status: RiderStatus;
    createdAt: Date;
    updatedAt: Date;
}

export interface CreateRiderProfileInput {
    licenceNumber: string;
    vehicleModel: string;
    vehicleRegistration?: string | null;
}

export interface ChangeRiderStatusInput {
    status: Extract<RiderStatus, "AVAILABLE" | "OFFLINE">;
}

export interface RiderLocation {
    latitude: number;
    longitude: number;
}

export interface UpdateRiderLocationInput {
    latitude: number;
    longitude: number;
    heading?: number | null;
    speedMps?: number | null;
    accuracyM?: number | null;
    recordedAt?: string;
}

export interface RiderLocationResponse {
    riderId: string;
    latitude: number;
    longitude: number;
    updatedAt: string;
    ignored?: boolean;
    reason?: "STALE_LOCATION";
    activeOrderCount?: number;
}

export type RiderConnectivityStatus = "ACTIVE" | "STALE";

export interface RiderHeartbeatResponse {
    status: "ACTIVE";
    expiresIn: number;
}

export interface RiderCapacityResponse {
    riderId: string;
    maxCapacity: number;
    activeDeliveries: number;
    availableCapacity: number;
    canAcceptDelivery: boolean;
}

export type RiderEligibilityReason =
    | "RIDER_PROFILE_NOT_FOUND"
    | "RIDER_OFFLINE"
    | "RIDER_INACTIVE"
    | "RIDER_CAPACITY_FULL";

export interface RiderEligibilityResponse {
    eligible: boolean;
    reason?: RiderEligibilityReason;
    availableCapacity: number;
}