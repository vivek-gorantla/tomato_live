import { z } from "zod";
import { paginationQuerySchema, uuidSchema } from "../../shared/schemas/common.schema.js";

export const createRestaurantSchema = z.object({
    name: z.string().trim().min(2, "Restaurant name must be at least 2 characters").max(120),
    description: z.string().trim().max(500).nullable().optional(),
    address: z.string().trim().min(5, "Address must be at least 5 characters").max(300),
    phone: z.string().trim().min(7).max(20).nullable().optional(),
    isActive: z.boolean().optional(),
    // Honored only when the caller is ADMIN; ignored for RESTAURANT owners.
    ownerId: uuidSchema.optional()
});

export const updateRestaurantSchema = z
    .object({
        name: z.string().trim().min(2).max(120).optional(),
        description: z.string().trim().max(500).nullable().optional(),
        address: z.string().trim().min(5).max(300).optional(),
        phone: z.string().trim().min(7).max(20).nullable().optional(),
        isActive: z.boolean().optional()
    })
    .refine((data) => Object.keys(data).length > 0, {
        message: "At least one field must be provided for update"
    });

export const listRestaurantsQuerySchema = paginationQuerySchema.extend({
    search: z.string().trim().min(1).max(100).optional()
});
