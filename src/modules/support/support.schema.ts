import { z } from "zod";
import { DelayReason } from "../../generated/prisma/enums.js";
import { SUPPORT_LIMITS } from "./support.constants.js";

export const askSupportSchema = z.object({
    question: z
        .string()
        .trim()
        .min(
            SUPPORT_LIMITS.MIN_QUESTION_LENGTH,
            `Question must be at least ${SUPPORT_LIMITS.MIN_QUESTION_LENGTH} characters`
        )
        .max(
            SUPPORT_LIMITS.MAX_QUESTION_LENGTH,
            `Question must be at most ${SUPPORT_LIMITS.MAX_QUESTION_LENGTH} characters`
        ),
    orderId: z.string().uuid("orderId must be a valid UUID").optional()
});

export const delayReasonEnumSchema = z.nativeEnum(DelayReason);

export const listDelayAnalysesQuerySchema = z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(SUPPORT_LIMITS.MAX_DELAY_LIST_LIMIT)
        .default(SUPPORT_LIMITS.DEFAULT_DELAY_LIST_LIMIT),
    primaryReason: delayReasonEnumSchema.optional(),
    restaurantId: z.string().uuid("restaurantId must be a valid UUID").optional(),
    minDelayMinutes: z.coerce.number().int().min(0).optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional()
});

export type AskSupportInput = z.infer<typeof askSupportSchema>;
export type ListDelayAnalysesQuery = z.infer<typeof listDelayAnalysesQuerySchema>;
