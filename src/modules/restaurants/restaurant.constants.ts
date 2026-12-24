export const RESTAURANT_ERROR_CODES = {
    RESTAURANT_NOT_FOUND: "RESTAURANT_NOT_FOUND",
    RESTAURANT_INACTIVE: "RESTAURANT_INACTIVE",
    RESTAURANT_FORBIDDEN: "RESTAURANT_FORBIDDEN",
    INVALID_OWNER: "INVALID_OWNER"
} as const;

export const RESTAURANT_REDIS_KEYS = {
    restaurantMenu: (restaurantId: string) => `menu:restaurant:${restaurantId}`
} as const;

export const PUBLIC_RESTAURANT_SELECT = {
    id: true,
    ownerId: true,
    name: true,
    description: true,
    address: true,
    latitude: true,
    longitude: true,
    phone: true,
    isActive: true,
    createdAt: true,
    updatedAt: true
} as const;
