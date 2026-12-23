import { z } from "zod";
import { uuidSchema } from "../../shared/schemas/common.schema.js";

export const restaurantCategoryParamsSchema = z.object({
    id: uuidSchema,
    categoryId: uuidSchema
});

export const restaurantItemParamsSchema = z.object({
    id: uuidSchema,
    itemId: uuidSchema
});

export const createCategorySchema = z.object({
    name: z.string().trim().min(2, "Category name must be at least 2 characters").max(80),
    description: z.string().trim().max(300).nullable().optional(),
    sortOrder: z.number().int().min(0).max(10000).optional(),
    isActive: z.boolean().optional()
});

export const updateCategorySchema = z
    .object({
        name: z.string().trim().min(2).max(80).optional(),
        description: z.string().trim().max(300).nullable().optional(),
        sortOrder: z.number().int().min(0).max(10000).optional(),
        isActive: z.boolean().optional()
    })
    .refine((data) => Object.keys(data).length > 0, {
        message: "At least one field must be provided for update"
    });

export const createMenuItemSchema = z.object({
    categoryId: uuidSchema,
    name: z.string().trim().min(2, "Item name must be at least 2 characters").max(120),
    description: z.string().trim().max(500).nullable().optional(),
    pricePaise: z
        .number()
        .int("Price must be an integer in paise")
        .min(0, "Price cannot be negative")
        .max(100_000_000),
    // null = unlimited stock; 0 = out of stock
    stockQuantity: z
        .number()
        .int("Stock quantity must be an integer")
        .min(0, "Stock quantity cannot be negative")
        .max(1_000_000)
        .nullable()
        .optional(),
    isAvailable: z.boolean().optional()
});

export const updateMenuItemSchema = z
    .object({
        categoryId: uuidSchema.optional(),
        name: z.string().trim().min(2).max(120).optional(),
        description: z.string().trim().max(500).nullable().optional(),
        pricePaise: z.number().int().min(0).max(100_000_000).optional(),
        stockQuantity: z.number().int().min(0).max(1_000_000).nullable().optional(),
        isAvailable: z.boolean().optional()
    })
    .refine((data) => Object.keys(data).length > 0, {
        message: "At least one field must be provided for update"
    });
