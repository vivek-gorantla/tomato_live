export interface PublicMenuItem {
    id: string;
    categoryId: string;
    name: string;
    description: string | null;
    pricePaise: number;
    stockQuantity: number | null;
    isAvailable: boolean;
    createdAt: Date;
    updatedAt: Date;
}

export interface PublicMenuCategory {
    id: string;
    restaurantId: string;
    name: string;
    description: string | null;
    sortOrder: number;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
}

export interface RestaurantMenuResponse {
    restaurant: {
        id: string;
        name: string;
        isActive: boolean;
    };
    categories: Array<{
        id: string;
        name: string;
        description: string | null;
        sortOrder: number;
        items: Array<{
            id: string;
            name: string;
            description: string | null;
            pricePaise: number;
            stockQuantity: number | null;
            isAvailable: boolean;
        }>;
    }>;
}

export interface CreateCategoryInput {
    name: string;
    description?: string | null;
    sortOrder?: number;
    isActive?: boolean;
}

export interface UpdateCategoryInput {
    name?: string;
    description?: string | null;
    sortOrder?: number;
    isActive?: boolean;
}

export interface CreateMenuItemInput {
    categoryId: string;
    name: string;
    description?: string | null;
    pricePaise: number;
    stockQuantity?: number | null;
    isAvailable?: boolean;
}

export interface UpdateMenuItemInput {
    categoryId?: string;
    name?: string;
    description?: string | null;
    pricePaise?: number;
    stockQuantity?: number | null;
    isAvailable?: boolean;
}
