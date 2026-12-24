import { z } from "zod";
import { paginationQuerySchema, uuidSchema } from "../../shared/schemas/common.schema.js";
import { MAX_REDIS_GEO_LATITUDE } from "../riders/rider.constants.js";

const latitudeSchema = z
    .number()
    .min(-MAX_REDIS_GEO_LATITUDE)
    .max(MAX_REDIS_GEO_LATITUDE);
const longitudeSchema = z.number().min(-180).max(180);

function hasValidCoordinatePair(data: {
    latitude?: number | null;
    longitude?: number | null;
}): boolean {
    const hasLat = data.latitude !== undefined;
    const hasLng = data.longitude !== undefined;
    if (!hasLat && !hasLng) {
        return true;
    }
    if (hasLat !== hasLng) {
        return false;
    }
    return (
        (data.latitude === null && data.longitude === null) ||
        (data.latitude !== null && data.longitude !== null)
    );
}

export const createRestaurantSchema = z
    .object({
        name: z.string().trim().min(2, "Restaurant name must be at least 2 characters").max(120),
        description: z.string().trim().max(500).nullable().optional(),
        address: z.string().trim().min(5, "Address must be at least 5 characters").max(300),
        latitude: latitudeSchema.nullable().optional(),
        longitude: longitudeSchema.nullable().optional(),
        phone: z.string().trim().min(7).max(20).nullable().optional(),
        isActive: z.boolean().optional(),
        // Honored only when the caller is ADMIN; ignored for RESTAURANT owners.
        ownerId: uuidSchema.optional()
    })
    .refine(hasValidCoordinatePair, {
        message: "Both latitude and longitude must be provided together (or both null)",
        path: ["latitude"]
    });

export const updateRestaurantSchema = z
    .object({
        name: z.string().trim().min(2).max(120).optional(),
        description: z.string().trim().max(500).nullable().optional(),
        address: z.string().trim().min(5).max(300).optional(),
        latitude: latitudeSchema.nullable().optional(),
        longitude: longitudeSchema.nullable().optional(),
        phone: z.string().trim().min(7).max(20).nullable().optional(),
        isActive: z.boolean().optional()
    })
    .refine((data) => Object.keys(data).length > 0, {
        message: "At least one field must be provided for update"
    })
    .refine(hasValidCoordinatePair, {
        message: "Both latitude and longitude must be provided together (or both null)",
        path: ["latitude"]
    });

export const listRestaurantsQuerySchema = paginationQuerySchema.extend({
    search: z.string().trim().min(1).max(100).optional()
});
