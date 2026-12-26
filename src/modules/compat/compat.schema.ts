import { z } from "zod";
import { OrderStatus } from "../../generated/prisma/enums.js";
import { MAX_REDIS_GEO_LATITUDE } from "../riders/rider.constants.js";
import { MAX_ITEM_QUANTITY, MAX_ORDER_ITEMS } from "../orders/order.constants.js";
import { SUPPORT_LIMITS } from "../support/support.constants.js";

const uuidSchema = z.string().uuid("Must be a valid UUID");

export const evalActorsSchema = z
    .object({
        riders: z.number().int().min(0).max(500).default(0),
        restaurants: z.number().int().min(0).max(100).default(0),
        customers: z.number().int().min(0).max(500).default(0),
        near: z.object({
            lat: z
                .number()
                .finite()
                .min(-MAX_REDIS_GEO_LATITUDE)
                .max(MAX_REDIS_GEO_LATITUDE),
            lng: z.number().finite().min(-180).max(180)
        }),
        rider_capacity: z.number().int().min(1).max(10).default(2)
    });

export type EvalActorsInput = z.infer<typeof evalActorsSchema>;

const compatOrderItemSchema = z
    .object({
        menuItemId: uuidSchema.optional(),
        menu_item_id: uuidSchema.optional(),
        quantity: z.number().int().min(1).max(MAX_ITEM_QUANTITY)
    })
    .superRefine((item, ctx) => {
        if (!item.menuItemId && !item.menu_item_id) {
            ctx.addIssue({
                code: "custom",
                path: ["menuItemId"],
                message: "menuItemId (or menu_item_id) is required"
            });
        }
    });

export const compatCreateOrderSchema = z
    .object({
        restaurantId: uuidSchema.optional(),
        restaurant_id: uuidSchema.optional(),
        items: z
            .array(compatOrderItemSchema)
            .min(1, "At least one menu item is required")
            .max(MAX_ORDER_ITEMS),
        deliveryAddress: z.string().trim().min(5).max(400).optional(),
        delivery_address: z.string().trim().min(5).max(400).optional(),
        deliveryLatitude: z
            .number()
            .finite()
            .min(-MAX_REDIS_GEO_LATITUDE)
            .max(MAX_REDIS_GEO_LATITUDE)
            .nullable()
            .optional(),
        delivery_latitude: z
            .number()
            .finite()
            .min(-MAX_REDIS_GEO_LATITUDE)
            .max(MAX_REDIS_GEO_LATITUDE)
            .nullable()
            .optional(),
        delivery_lat: z
            .number()
            .finite()
            .min(-MAX_REDIS_GEO_LATITUDE)
            .max(MAX_REDIS_GEO_LATITUDE)
            .nullable()
            .optional(),
        deliveryLongitude: z.number().finite().min(-180).max(180).nullable().optional(),
        delivery_longitude: z.number().finite().min(-180).max(180).nullable().optional(),
        delivery_lng: z.number().finite().min(-180).max(180).nullable().optional(),
        dropoff: z
            .object({
                lat: z
                    .number()
                    .finite()
                    .min(-MAX_REDIS_GEO_LATITUDE)
                    .max(MAX_REDIS_GEO_LATITUDE),
                lng: z.number().finite().min(-180).max(180)
            })
            .optional(),
        notes: z.string().trim().max(500).nullable().optional()
    })
    .superRefine((data, ctx) => {
        if (!data.restaurantId && !data.restaurant_id) {
            ctx.addIssue({
                code: "custom",
                path: ["restaurantId"],
                message: "restaurantId (or restaurant_id) is required"
            });
        }
        if (!data.deliveryAddress && !data.delivery_address) {
            ctx.addIssue({
                code: "custom",
                path: ["deliveryAddress"],
                message: "deliveryAddress (or delivery_address) is required"
            });
        }
        const lat =
            data.deliveryLatitude ??
            data.delivery_latitude ??
            data.delivery_lat ??
            data.dropoff?.lat ??
            null;
        const lng =
            data.deliveryLongitude ??
            data.delivery_longitude ??
            data.delivery_lng ??
            data.dropoff?.lng ??
            null;
        if ((lat !== null) !== (lng !== null)) {
            ctx.addIssue({
                code: "custom",
                path: [lat !== null ? "deliveryLongitude" : "deliveryLatitude"],
                message: "delivery latitude and longitude must be provided together"
            });
        }
    });

export const COMPAT_STATUS_MAP: Readonly<Record<string, OrderStatus>> = {
    PLACED: OrderStatus.PLACED,
    ACCEPTED: OrderStatus.CONFIRMED,
    CONFIRMED: OrderStatus.CONFIRMED,
    PREPARING: OrderStatus.PREPARING,
    READY: OrderStatus.READY_FOR_PICKUP,
    READY_FOR_PICKUP: OrderStatus.READY_FOR_PICKUP,
    PICKED_UP: OrderStatus.OUT_FOR_DELIVERY,
    OUT_FOR_DELIVERY: OrderStatus.OUT_FOR_DELIVERY,
    DELIVERED: OrderStatus.DELIVERED,
    CANCELLED: OrderStatus.CANCELLED,
    REJECTED: OrderStatus.REJECTED
};

export const compatUpdateOrderStatusSchema = z.object({
    status: z
        .string()
        .trim()
        .transform((s) => s.toUpperCase())
        .refine((s) => s in COMPAT_STATUS_MAP, {
            message:
                "status must be one of ACCEPTED, CONFIRMED, PREPARING, READY, READY_FOR_PICKUP, PICKED_UP, OUT_FOR_DELIVERY, DELIVERED, CANCELLED, REJECTED"
        })
        .transform((s) => COMPAT_STATUS_MAP[s]),
    note: z.string().trim().max(500).nullable().optional(),
    reason: z.string().trim().min(1).max(500).nullable().optional()
});

export const compatRiderLocationSchema = z
    .object({
        latitude: z
            .number()
            .finite()
            .min(-MAX_REDIS_GEO_LATITUDE)
            .max(MAX_REDIS_GEO_LATITUDE)
            .optional(),
        lat: z
            .number()
            .finite()
            .min(-MAX_REDIS_GEO_LATITUDE)
            .max(MAX_REDIS_GEO_LATITUDE)
            .optional(),
        longitude: z.number().finite().min(-180).max(180).optional(),
        lng: z.number().finite().min(-180).max(180).optional(),
        heading: z.number().finite().min(0).lt(360).nullable().optional(),
        speedMps: z.number().finite().min(0).max(50).nullable().optional(),
        speed_mps: z.number().finite().min(0).max(50).nullable().optional(),
        accuracyM: z.number().finite().min(0).max(5000).nullable().optional(),
        accuracy_m: z.number().finite().min(0).max(5000).nullable().optional(),
        recordedAt: z.string().datetime({ offset: true }).optional(),
        recorded_at: z.string().datetime({ offset: true }).optional()
    })
    .superRefine((data, ctx) => {
        if (data.latitude === undefined && data.lat === undefined) {
            ctx.addIssue({
                code: "custom",
                path: ["lat"],
                message: "lat (or latitude) is required"
            });
        }
        if (data.longitude === undefined && data.lng === undefined) {
            ctx.addIssue({
                code: "custom",
                path: ["lng"],
                message: "lng (or longitude) is required"
            });
        }
    });

export const compatRiderIdParamSchema = z.object({
    id: uuidSchema
});

export const compatRiderOfferParamsSchema = z.object({
    id: uuidSchema,
    offerId: uuidSchema
});

export const compatOrderIdParamSchema = z.object({
    id: uuidSchema
});

export const compatSupportAskSchema = z.object({
    question: z
        .string()
        .trim()
        .min(SUPPORT_LIMITS.MIN_QUESTION_LENGTH)
        .max(SUPPORT_LIMITS.MAX_QUESTION_LENGTH),
    orderId: uuidSchema.optional(),
    order_id: uuidSchema.optional()
});
