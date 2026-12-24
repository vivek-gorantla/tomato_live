import { z } from "zod";
import { uuidSchema } from "../../shared/schemas/common.schema.js";

export const offerIdParamSchema = z.object({
    offerId: uuidSchema
});

export type OfferIdParam = z.infer<typeof offerIdParamSchema>;
