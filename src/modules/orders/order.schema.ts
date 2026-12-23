import { z } from "zod";
import { uuidSchema } from "../../shared/schemas/common.schema.js";
import { MAX_ITEM_QUANTITY, MAX_ORDER_ITEMS } from "./order.constants.js";

export const orderItemInputSchema = z.object({
    menuItemId: uuidSchema,
    quantity: z
        .number()
        .int("Quantity must be an integer")
        .min(1, "Quantity must be at least 1")
        .max(MAX_ITEM_QUANTITY, `Quantity cannot exceed ${MAX_ITEM_QUANTITY}`)
});

export const createOrderSchema = z.object({
    restaurantId: uuidSchema,
    items: z
        .array(orderItemInputSchema)
        .min(1, "At least one menu item is required")
        .max(MAX_ORDER_ITEMS, `Order cannot contain more than ${MAX_ORDER_ITEMS} line items`),
    deliveryAddress: z
        .string()
        .trim()
        .min(5, "Delivery address must be at least 5 characters")
        .max(400),
    notes: z.string().trim().max(500).nullable().optional()
});

export const idempotencyKeySchema = z
    .string()
    .trim()
    .min(1, "Idempotency-Key header cannot be empty")
    .max(128, "Idempotency-Key header cannot exceed 128 characters")
    .regex(
        /^[\x21-\x7E]+$/,
        "Idempotency-Key must contain only printable ASCII characters without spaces"
    );
