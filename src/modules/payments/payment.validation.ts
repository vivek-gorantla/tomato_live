import { z } from "zod";
import { uuidSchema } from "../../shared/schemas/common.schema.js";
import {
    MOCK_SIMULATION_CONFIG,
    PAYMENT_WEBHOOK_EVENT_TYPES
} from "./payment.constants.js";

export const initiatePaymentSchema = z.object({
    orderId: uuidSchema
});

export const paymentIdParamSchema = z.object({
    paymentId: uuidSchema
});

export const paymentIdempotencyKeySchema = z
    .string()
    .trim()
    .min(1, "Idempotency-Key header cannot be empty")
    .max(128, "Idempotency-Key header cannot exceed 128 characters")
    .regex(
        /^[\x21-\x7E]+$/,
        "Idempotency-Key must contain only printable ASCII characters without spaces"
    );

export const simulateMockPaymentSchema = z.object({
    outcome: z.enum(["SUCCESS", "FAILED"]),
    delayMs: z
        .number()
        .int()
        .min(0)
        .max(MOCK_SIMULATION_CONFIG.MAX_DELAY_MS)
        .optional()
        .default(0),
    duplicateCount: z.number().int().min(1).max(5).optional().default(1),
    invalidSignature: z.boolean().optional().default(false),
    simulateNetworkFailure: z.boolean().optional().default(false),
    failureCode: z.string().trim().min(1).max(100).optional(),
    failureReason: z.string().trim().min(1).max(300).optional()
});

export const paymentWebhookPayloadSchema = z.object({
    eventId: z.string().trim().min(1).max(128),
    eventType: z.enum([
        PAYMENT_WEBHOOK_EVENT_TYPES.PAYMENT_SUCCEEDED,
        PAYMENT_WEBHOOK_EVENT_TYPES.PAYMENT_FAILED
    ]),
    occurredAt: z.string().datetime(),
    data: z.object({
        providerReference: z.string().trim().min(1).max(128),
        orderId: uuidSchema,
        paymentId: uuidSchema.optional(),
        amountPaise: z.number().int().positive(),
        currency: z
            .string()
            .trim()
            .toUpperCase()
            .regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO code"),
        failureCode: z.string().trim().max(100).nullable().optional(),
        failureReason: z.string().trim().max(300).nullable().optional()
    })
});
