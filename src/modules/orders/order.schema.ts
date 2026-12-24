import { z } from "zod";
import { OrderStatus } from "../../generated/prisma/enums.js";
import { paginationQuerySchema, uuidSchema } from "../../shared/schemas/common.schema.js";
import { MAX_REDIS_GEO_LATITUDE } from "../riders/rider.constants.js";
import { MAX_ITEM_QUANTITY, MAX_ORDER_ITEMS } from "./order.constants.js";

export const orderItemInputSchema = z.object({
    menuItemId: uuidSchema,
    quantity: z
        .number()
        .int("Quantity must be an integer")
        .min(1, "Quantity must be at least 1")
        .max(MAX_ITEM_QUANTITY, `Quantity cannot exceed ${MAX_ITEM_QUANTITY}`)
});

export const createOrderSchema = z
    .object({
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
        deliveryLatitude: z
            .number()
            .finite()
            .min(-MAX_REDIS_GEO_LATITUDE)
            .max(MAX_REDIS_GEO_LATITUDE)
            .nullable()
            .optional(),
        deliveryLongitude: z
            .number()
            .finite()
            .min(-180)
            .max(180)
            .nullable()
            .optional(),
        notes: z.string().trim().max(500).nullable().optional()
    })
    .superRefine((data, ctx) => {
        const hasLat =
            data.deliveryLatitude !== undefined && data.deliveryLatitude !== null;
        const hasLng =
            data.deliveryLongitude !== undefined && data.deliveryLongitude !== null;
        if (hasLat !== hasLng) {
            ctx.addIssue({
                code: "custom",
                path: [hasLat ? "deliveryLongitude" : "deliveryLatitude"],
                message: "deliveryLatitude and deliveryLongitude must be provided together"
            });
        }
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

export const acceptOrderSchema = z
    .object({
        note: z.string().trim().max(500).nullable().optional()
    })
    .default({});

export const reasonActionSchema = z
    .object({
        reason: z.string().trim().min(1).max(500).nullable().optional()
    })
    .default({});

export const updateOrderStatusSchema = z.object({
    status: z.enum([
        OrderStatus.CONFIRMED,
        OrderStatus.PREPARING,
        OrderStatus.READY_FOR_PICKUP,
        OrderStatus.OUT_FOR_DELIVERY,
        OrderStatus.DELIVERED
    ]),
    note: z.string().trim().max(500).nullable().optional()
});

export const assignRiderSchema = z.object({
    riderId: uuidSchema
});

export const listOrdersQuerySchema = paginationQuerySchema.extend({
    status: z.nativeEnum(OrderStatus).optional(),
    restaurantId: uuidSchema.optional()
});
