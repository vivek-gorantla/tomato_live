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