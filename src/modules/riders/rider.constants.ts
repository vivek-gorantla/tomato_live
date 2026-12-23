export const RIDER_ERROR_CODES = {
    RIDER_PROFILE_NOT_FOUND: "RIDER_PROFILE_NOT_FOUND",
    RIDER_PROFILE_ALREADY_EXISTS: "RIDER_PROFILE_ALREADY_EXISTS",
    RIDER_PROFILE_CONFLICT: "RIDER_PROFILE_CONFLICT",
    UNAUTHORIZED_RIDER: "UNAUTHORIZED_RIDER",
    INVALID_RIDER_STATUS: "INVALID_RIDER_STATUS",
    RIDER_ALREADY_ON_DELIVERY: "RIDER_ALREADY_ON_DELIVERY",
    RIDER_STATUS_UPDATE_CONFLICT: "RIDER_STATUS_UPDATE_CONFLICT"
} as const;

export const RIDER_PROFILE_SELECT = {
    id: true,
    userId: true,
    licenceNumber: true,
    vehicleModel: true,
    vehicleRegistration: true,
    status: true,
    createdAt: true,
    updatedAt: true
} as const;
