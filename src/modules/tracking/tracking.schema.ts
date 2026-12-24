import { z } from "zod";
import { uuidSchema } from "../../shared/schemas/common.schema.js";
import { MAX_REDIS_GEO_LATITUDE } from "../riders/rider.constants.js";
import { TRACKING_CONFIG } from "./tracking.constants.js";

export const orderIdParamSchema = z.object({
    orderId: uuidSchema
});

export const deliveryActionSchema = z
    .object({
        latitude: z
            .number()
            .finite()
            .min(-MAX_REDIS_GEO_LATITUDE)
            .max(MAX_REDIS_GEO_LATITUDE)
            .optional(),
        longitude: z.number().finite().min(-180).max(180).optional(),
        note: z.string().trim().max(500).nullable().optional()
    })
    .strict()
    .superRefine((data, ctx) => {
        const hasLat = data.latitude !== undefined;
        const hasLng = data.longitude !== undefined;
        if (hasLat !== hasLng) {
            ctx.addIssue({
                code: "custom",
                path: [hasLat ? "longitude" : "latitude"],
                message: "latitude and longitude must be provided together"
            });
        }
    })
    .default({});

export const locationHistoryQuerySchema = z.object({
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(TRACKING_CONFIG.MAX_HISTORY_LIMIT)
        .default(TRACKING_CONFIG.DEFAULT_HISTORY_LIMIT),
    before: z.string().datetime({ offset: true }).optional(),
    after: z.string().datetime({ offset: true }).optional()
});

export const trackingStreamQuerySchema = z.object({
    ticket: z.string().trim().min(16).max(256).optional(),
    lastEventId: z.string().trim().regex(/^\d+$/).optional()
});
