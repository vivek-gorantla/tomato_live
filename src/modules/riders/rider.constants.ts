export const RIDER_ERROR_CODES = {
    RIDER_PROFILE_NOT_FOUND: "RIDER_PROFILE_NOT_FOUND",
    RIDER_PROFILE_ALREADY_EXISTS: "RIDER_PROFILE_ALREADY_EXISTS",
    RIDER_PROFILE_CONFLICT: "RIDER_PROFILE_CONFLICT",
    UNAUTHORIZED_RIDER: "UNAUTHORIZED_RIDER",
    INVALID_RIDER_STATUS: "INVALID_RIDER_STATUS",
    RIDER_ALREADY_ON_DELIVERY: "RIDER_ALREADY_ON_DELIVERY",
    RIDER_STATUS_UPDATE_CONFLICT: "RIDER_STATUS_UPDATE_CONFLICT",
    RIDER_NOT_ONLINE: "RIDER_NOT_ONLINE",
    INVALID_RIDER_LOCATION: "INVALID_RIDER_LOCATION",
    RIDER_LOCATION_NOT_FOUND: "RIDER_LOCATION_NOT_FOUND"
} as const;

export const RIDER_PROFILE_SELECT = {
    id: true,
    userId: true,
    licenceNumber: true,
    vehicleModel: true,
    vehicleRegistration: true,
    capacity: true,
    status: true,
    createdAt: true,
    updatedAt: true
} as const;


export const RIDER_HEARTBEAT_INTERVAL_SECONDS = 15;
export const RIDER_HEARTBEAT_TTL_SECONDS = 60;

export const RIDER_REDIS_KEYS = {
    LOCATIONS: "riders:locations",
    heartbeat: (riderId: string) => `riders:heartbeat:${riderId}`
} as const;

// Redis GEOADD uses Web Mercator projection, which rejects latitudes outside this range.
export const MAX_REDIS_GEO_LATITUDE = 85.05112878;



export const RIDER_CAPACITY_CONFIG = {
    MAX_CONCURRENT_DELIVERIES: 2
} as const;

export const RIDER_ACTIVE_ORDER_STATUSES = [
    "PLACED",
    "CONFIRMED",
    "PREPARING",
    "READY_FOR_PICKUP",
    "OUT_FOR_DELIVERY"
] as const;