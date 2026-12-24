import type { Role } from "../../generated/prisma/enums.js";

export interface RestaurantActor {
    id: string;
    role: Role;
}

export interface PublicRestaurant {
    id: string;
    ownerId: string;
    name: string;
    description: string | null;
    address: string;
    latitude: number | null;
    longitude: number | null;
    phone: string | null;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
}

export interface CreateRestaurantInput {
    name: string;
    description?: string | null;
    address: string;
    latitude?: number | null;
    longitude?: number | null;
    phone?: string | null;
    isActive?: boolean;
    ownerId?: string;
}

export interface UpdateRestaurantInput {
    name?: string;
    description?: string | null;
    address?: string;
    latitude?: number | null;
    longitude?: number | null;
    phone?: string | null;
    isActive?: boolean;
}

export interface ListRestaurantsQuery {
    page: number;
    limit: number;
    search?: string;
}

export interface PaginatedRestaurants {
    items: PublicRestaurant[];
    pagination: {
        page: number;
        limit: number;
        total: number;
        totalPages: number;
    };
}
