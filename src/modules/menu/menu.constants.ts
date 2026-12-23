export const MENU_CACHE_TTL_SECONDS = 300; // 5 minutes

export const MENU_ERROR_CODES = {
    CATEGORY_NOT_FOUND: "CATEGORY_NOT_FOUND",
    CATEGORY_ALREADY_EXISTS: "CATEGORY_ALREADY_EXISTS",
    MENU_ITEM_NOT_FOUND: "MENU_ITEM_NOT_FOUND"
} as const;

export const PUBLIC_CATEGORY_SELECT = {
    id: true,
    restaurantId: true,
    name: true,
    description: true,
    sortOrder: true,
    isActive: true,
    createdAt: true,
    updatedAt: true
} as const;

export const PUBLIC_MENU_ITEM_SELECT = {
    id: true,
    categoryId: true,
    name: true,
    description: true,
    pricePaise: true,
    stockQuantity: true,
    isAvailable: true,
    createdAt: true,
    updatedAt: true
} as const;
