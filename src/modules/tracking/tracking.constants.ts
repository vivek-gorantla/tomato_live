export const TRACKING_ERROR_CODES = {
    DELIVERY_NOT_FOUND: "DELIVERY_NOT_FOUND",
    DELIVERY_FORBIDDEN: "DELIVERY_FORBIDDEN",
    INVALID_DELIVERY_TRANSITION: "INVALID_DELIVERY_TRANSITION",
    DELIVERY_STATUS_CONFLICT: "DELIVERY_STATUS_CONFLICT",
    TRACKING_NOT_AVAILABLE: "TRACKING_NOT_AVAILABLE",
    INVALID_SSE_TICKET: "INVALID_SSE_TICKET",
    SSE_CONNECTION_LIMIT_EXCEEDED: "SSE_CONNECTION_LIMIT_EXCEEDED",
    INVALID_TRACKING_COORDINATES: "INVALID_TRACKING_COORDINATES"
} as const;

export const TRACKING_EVENTS = {
    DELIVERY_ASSIGNED: "DELIVERY_ASSIGNED",
    DELIVERY_ARRIVED_RESTAURANT: "DELIVERY_ARRIVED_RESTAURANT",
    DELIVERY_PICKED_UP: "DELIVERY_PICKED_UP",
    DELIVERY_DELIVERED: "DELIVERY_DELIVERED",
    DELIVERY_CANCELLED: "DELIVERY_CANCELLED"
} as const;

export const SSE_EVENT_TYPES = {
    SNAPSHOT: "tracking.snapshot",
    STATUS_CHANGED: "delivery.status_changed",
    LOCATION_UPDATED: "rider.location_updated",
    ETA_UPDATED: "eta.updated",
    COMPLETED: "tracking.completed"
} as const;

export const TRACKING_REDIS_KEYS = {
    riderMeta: (riderProfileId: string) => `tracking:rider:meta:${riderProfileId}`,
    riderPersist: (riderProfileId: string) => `tracking:rider:persist:${riderProfileId}`,
    riderActiveOrders: (riderProfileId: string) =>
        `tracking:rider:active-orders:${riderProfileId}`,
    orderSnapshot: (orderId: string) => `tracking:order:snapshot:${orderId}`,
    orderSeq: (orderId: string) => `tracking:order:seq:${orderId}`,
    orderEvents: (orderId: string) => `tracking:order:events:${orderId}`,
    orderChannel: (orderId: string) => `tracking:channel:order:${orderId}`,
    sseTicket: (ticketId: string) => `tracking:sse-ticket:${ticketId}`
} as const;

export const TRACKING_CONFIG = {
    RIDER_META_TTL_SECONDS: 300, // 5 min
    RIDER_PERSIST_TTL_SECONDS: 300, // 5 min
    ACTIVE_ORDERS_TTL_SECONDS: 21_600, // 6 hours
    ORDER_SNAPSHOT_ACTIVE_TTL_SECONDS: 21_600, // 6 hours
    ORDER_SNAPSHOT_TERMINAL_TTL_SECONDS: 1_800, // 30 min
    ORDER_SEQ_TTL_SECONDS: 21_600, // 6 hours
    ORDER_EVENTS_TTL_SECONDS: 1_800, // 30 min
    ORDER_EVENTS_MAX_LENGTH: 50,
    SSE_TICKET_TTL_SECONDS: 60,
    SSE_KEEP_ALIVE_INTERVAL_MS: 20_000,
    SSE_MAX_CONNECTIONS_PER_USER: 5,
    SSE_MAX_CONNECTIONS_PER_ORDER: 20,
    FUTURE_TIMESTAMP_MAX_SKEW_MS: 30_000,
    PERSIST_MIN_INTERVAL_MS: 15_000,
    PERSIST_MIN_DISTANCE_METERS: 50,
    LOCATION_STALE_THRESHOLD_MS: 60_000,
    MAX_HISTORY_LIMIT: 500,
    DEFAULT_HISTORY_LIMIT: 100
} as const;

export const ETA_CONFIG = {
    URBAN_ROAD_FACTOR: 1.35,
    DEFAULT_CITY_SPEED_KMH: 22,
    MIN_EFFECTIVE_SPEED_KMH: 10,
    MIN_SENSOR_SPEED_MPS: 1.5,
    MAX_SENSOR_SPEED_MPS: 18,
    SENSOR_SPEED_WEIGHT: 0.35,
    PICKUP_HANDOVER_BUFFER_MIN: 4,
    RESTAURANT_WAIT_BUFFER_MIN: 5,
    DROPOFF_BUFFER_MIN: 2,
    DROPOFF_BUFFER_MIN_DISTANCE_KM: 0.2
} as const;

export const DELIVERY_SELECT = {
    id: true,
    orderId: true,
    riderId: true,
    riderProfileId: true,
    status: true,
    assignedAt: true,
    arrivedAtRestaurantAt: true,
    pickedUpAt: true,
    deliveredAt: true,
    cancelledAt: true,
    pickupLatitude: true,
    pickupLongitude: true,
    dropoffLatitude: true,
    dropoffLongitude: true,
    lastLatitude: true,
    lastLongitude: true,
    lastLocationAt: true,
    etaMinutes: true,
    distanceRemainingKm: true,
    etaUpdatedAt: true,
    createdAt: true,
    updatedAt: true
} as const;

export const ACTIVE_DELIVERY_STATUSES = [
    "ASSIGNED",
    "ARRIVED_AT_RESTAURANT",
    "PICKED_UP"
] as const;

export const TERMINAL_ORDER_STATUS_SET: ReadonlySet<string> = new Set([
    "DELIVERED",
    "CANCELLED",
    "REJECTED"
]);
