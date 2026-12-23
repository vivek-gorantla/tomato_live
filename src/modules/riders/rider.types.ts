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
}

export interface RiderLocationResponse {
    riderId: string;
    latitude: number;
    longitude: number;
    updatedAt: string;
}

export type RiderConnectivityStatus = "ACTIVE" | "STALE";

export interface RiderHeartbeatResponse {
    status: "ACTIVE";
    expiresIn: number;
}