import { z } from "zod";
import { uuidSchema } from "../../shared/schemas/common.schema.js";
import { MAX_REDIS_GEO_LATITUDE } from "../riders/rider.constants.js";

export const offerIdParamSchema = z.object({
    offerId: uuidSchema
});

export type OfferIdParam = z.infer<typeof offerIdParamSchema>;

export const surgeQuerySchema = z.object({
    lat: z.coerce
        .number()
        .finite()
        .min(-MAX_REDIS_GEO_LATITUDE)
        .max(MAX_REDIS_GEO_LATITUDE),
    lng: z.coerce.number().finite().min(-180).max(180),
    radiusKm: z.coerce.number().finite().min(0.5).max(15).optional()
});

export type SurgeQuery = z.infer<typeof surgeQuerySchema>;
