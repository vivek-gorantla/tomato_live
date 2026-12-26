import { createHash } from "node:crypto";
import { z } from "zod";
import { Prisma } from "../../../generated/prisma/client.js";
import {
    OrderStatus,
    OutboxStatus,
    PaymentProviderType,
    PaymentStatus,
    WebhookEventStatus
} from "../../../generated/prisma/enums.js";
import { prisma } from "../../../config/database.js";
import { env } from "../../../config/env.js";
import { logger } from "../../../config/logger.js";
import { AppError } from "../../../shared/errors/app-error.js";
import { confirmOrderOnPaymentInTx } from "../../orders/order.service.js";
import { PAYMENT_ERROR_CODES, PAYMENT_EVENTS } from "../payment.constants.js";
import {
    createWebhookEventInTx,
    lockOrderForUpdate,
    updateWebhookEventInTx
} from "../payment.repository.js";
import { verifyTimestampedWebhookSignature } from "./timestamped-signature.service.js";

export const evalPaymentWebhookSchema = z.object({
    id: z.string().trim().min(1).max(200),
    type: z.enum(["payment.succeeded", "payment.failed"]),
    data: z.object({
        order_id: z.string().uuid("data.order_id must be a valid UUID"),
        amount: z.number().finite().positive("data.amount must be positive")
    })
});

export type EvalPaymentWebhookPayload = z.infer<typeof evalPaymentWebhookSchema>;

export interface EvalWebhookResult {
    received: true;
    status: "PROCESSED" | "DUPLICATE" | "IGNORED";
    duplicate: boolean;
    event_id: string;
    order_id?: string;
    order_status?: OrderStatus;
    payment_id?: string;
    payment_status?: PaymentStatus;
    reason?: string;
}

function isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function hashEventPayload(payload: EvalPaymentWebhookPayload): string {
    return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function parseEvalWebhookPayload(rawBody: Buffer): EvalPaymentWebhookPayload {
    let parsedJson: unknown;
    try {
        parsedJson = JSON.parse(rawBody.toString("utf8"));
    } catch {
        throw new AppError(
            400,
            "Webhook payload must be valid JSON",
            PAYMENT_ERROR_CODES.WEBHOOK_INVALID_PAYLOAD
        );
    }

    const result = evalPaymentWebhookSchema.safeParse(parsedJson);
    if (!result.success) {
        throw new AppError(
            400,
            "Invalid webhook payload structure",
            PAYMENT_ERROR_CODES.WEBHOOK_INVALID_PAYLOAD,
            result.error.flatten()
        );
    }

    return result.data;
}

/**
 * Handles the contract webhook endpoint:
 *   POST /api/payments/webhook
 *   Header: X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
 *   Body:   { "id": "...", "type": "payment.succeeded"|"payment.failed", "data": { "order_id", "amount" } }
 */
export async function processEvalPaymentWebhook(params: {
    rawBody: Buffer;
    signatureHeader: string | undefined;
    secret?: string;
    toleranceSeconds?: number;
    nowSeconds?: number;
}): Promise<EvalWebhookResult> {
    const verification = verifyTimestampedWebhookSignature({
        rawBody: params.rawBody,
        signatureHeader: params.signatureHeader,
        secret: params.secret ?? env.PAYMENT_WEBHOOK_SECRET,
        toleranceSeconds:
            params.toleranceSeconds ?? env.PAYMENT_WEBHOOK_TOLERANCE_SECONDS,
        nowSeconds: params.nowSeconds
    });

    if (!verification.valid) {
        logger.warn(
            { reason: verification.reason },
            "Security event: rejected /api/payments/webhook signature"
        );
        const code =
            verification.reason === "TIMESTAMP_OUT_OF_RANGE"
                ? "WEBHOOK_TIMESTAMP_OUT_OF_RANGE"
                : PAYMENT_ERROR_CODES.WEBHOOK_INVALID_SIGNATURE;
        throw new AppError(401, "Invalid webhook signature", code, {
            reason: verification.reason
        });
    }

    const payload = parseEvalWebhookPayload(params.rawBody);
    const provider = PaymentProviderType.MOCK;
    const targetStatus =
        payload.type === "payment.succeeded"
            ? PaymentStatus.SUCCEEDED
            : PaymentStatus.FAILED;

    try {
        const outcome = await prisma.$transaction(async (tx) => {
            // Atomic deduplication via unique (provider, providerEventId).
            const webhookEvent = await createWebhookEventInTx(tx, {
                provider,
                providerEventId: payload.id,
                eventType: payload.type,
                payload: payload as unknown as Prisma.InputJsonValue,
                status: WebhookEventStatus.RECEIVED
            });

            const lockedOrder = await lockOrderForUpdate(tx, payload.data.order_id);
            if (!lockedOrder) {
                await updateWebhookEventInTx(tx, webhookEvent.id, {
                    status: WebhookEventStatus.IGNORED,
                    processingError: "ORDER_NOT_FOUND",
                    processedAt: new Date()
                });
                return {
                    kind: "ignored" as const,
                    reason: "ORDER_NOT_FOUND",
                    result: {
                        received: true as const,
                        status: "IGNORED" as const,
                        duplicate: false,
                        event_id: payload.id,
                        order_id: payload.data.order_id,
                        reason: "ORDER_NOT_FOUND"
                    }
                };
            }

            if (payload.data.amount !== lockedOrder.totalAmountPaise) {
                logger.warn(
                    {
                        eventId: payload.id,
                        orderId: lockedOrder.id,
                        expectedAmount: lockedOrder.totalAmountPaise,
                        receivedAmount: payload.data.amount
                    },
                    "Security event: payment webhook amount mismatch"
                );
                await updateWebhookEventInTx(tx, webhookEvent.id, {
                    status: WebhookEventStatus.IGNORED,
                    processingError: "AMOUNT_MISMATCH",
                    processedAt: new Date()
                });
                return {
                    kind: "amount_mismatch" as const,
                    expected: lockedOrder.totalAmountPaise,
                    received: payload.data.amount
                };
            }

            const existingPayments = await tx.payment.findMany({
                where: { orderId: lockedOrder.id },
                orderBy: { attemptNumber: "desc" },
                select: {
                    id: true,
                    status: true,
                    attemptNumber: true,
                    providerReference: true
                }
            });

            const alreadySucceeded = existingPayments.find(
                (p) => p.status === PaymentStatus.SUCCEEDED
            );
            if (alreadySucceeded) {
                await updateWebhookEventInTx(tx, webhookEvent.id, {
                    paymentId: alreadySucceeded.id,
                    status: WebhookEventStatus.IGNORED,
                    processingError: "ORDER_ALREADY_PAID",
                    processedAt: new Date()
                });
                return {
                    kind: "done" as const,
                    result: {
                        received: true as const,
                        status: "IGNORED" as const,
                        duplicate: false,
                        event_id: payload.id,
                        order_id: lockedOrder.id,
                        order_status: lockedOrder.status as OrderStatus,
                        payment_id: alreadySucceeded.id,
                        payment_status: alreadySucceeded.status,
                        reason: "ORDER_ALREADY_PAID"
                    }
                };
            }

            if (
                targetStatus === PaymentStatus.SUCCEEDED &&
                lockedOrder.status !== OrderStatus.PLACED
            ) {
                await updateWebhookEventInTx(tx, webhookEvent.id, {
                    status: WebhookEventStatus.IGNORED,
                    processingError: "ORDER_NOT_ELIGIBLE_FOR_CONFIRMATION",
                    processedAt: new Date()
                });
                return {
                    kind: "done" as const,
                    result: {
                        received: true as const,
                        status: "IGNORED" as const,
                        duplicate: false,
                        event_id: payload.id,
                        order_id: lockedOrder.id,
                        order_status: lockedOrder.status as OrderStatus,
                        reason: "ORDER_NOT_ELIGIBLE_FOR_CONFIRMATION"
                    }
                };
            }

            const pendingPayment = existingPayments.find(
                (p) => p.status === PaymentStatus.PENDING
            );
            const paidAt = targetStatus === PaymentStatus.SUCCEEDED ? new Date() : null;
            const providerReference = pendingPayment?.providerReference ?? `evt_${payload.id}`;

            const payment = pendingPayment
                ? await tx.payment.update({
                      where: { id: pendingPayment.id },
                      data: {
                          status: targetStatus,
                          providerReference,
                          ...(paidAt
                              ? { paidAt, failureCode: null, failureReason: null }
                              : {
                                    failureCode: "PAYMENT_FAILED",
                                    failureReason: "Payment failed via webhook"
                                })
                      },
                      select: { id: true, status: true }
                  })
                : await tx.payment.create({
                      data: {
                          orderId: lockedOrder.id,
                          customerId: lockedOrder.customerId,
                          provider,
                          providerReference,
                          amountPaise: lockedOrder.totalAmountPaise,
                          currency: env.PAYMENT_CURRENCY,
                          status: targetStatus,
                          attemptNumber: (existingPayments[0]?.attemptNumber ?? 0) + 1,
                          idempotencyKey: `webhook_${payload.id}`.slice(0, 128),
                          requestHash: hashEventPayload(payload),
                          ...(paidAt
                              ? { paidAt }
                              : {
                                    failureCode: "PAYMENT_FAILED",
                                    failureReason: "Payment failed via webhook"
                                })
                      },
                      select: { id: true, status: true }
                  });

            let resultingOrderStatus = lockedOrder.status as OrderStatus;

            if (targetStatus === PaymentStatus.SUCCEEDED) {
                const confirmedOrder = await confirmOrderOnPaymentInTx(tx, {
                    orderId: lockedOrder.id,
                    paymentId: payment.id,
                    provider,
                    providerReference
                });
                resultingOrderStatus = confirmedOrder.status;

                await tx.outboxEvent.create({
                    data: {
                        eventType: PAYMENT_EVENTS.ORDER_CONFIRMED,
                        aggregateId: confirmedOrder.id,
                        payload: {
                            orderId: confirmedOrder.id,
                            paymentId: payment.id,
                            provider,
                            providerReference,
                            amountPaise: lockedOrder.totalAmountPaise,
                            currency: env.PAYMENT_CURRENCY,
                            paidAt: paidAt!.toISOString()
                        },
                        status: OutboxStatus.PENDING
                    }
                });
            }

            await updateWebhookEventInTx(tx, webhookEvent.id, {
                paymentId: payment.id,
                status: WebhookEventStatus.PROCESSED,
                processingError: null,
                processedAt: new Date()
            });

            return {
                kind: "done" as const,
                result: {
                    received: true as const,
                    status: "PROCESSED" as const,
                    duplicate: false,
                    event_id: payload.id,
                    order_id: lockedOrder.id,
                    order_status: resultingOrderStatus,
                    payment_id: payment.id,
                    payment_status: payment.status
                }
            };
        });

        if (outcome.kind === "amount_mismatch") {
            throw new AppError(
                400,
                "Webhook payment amount does not match order total",
                PAYMENT_ERROR_CODES.INVALID_PAYMENT_AMOUNT,
                { expected: outcome.expected, received: outcome.received }
            );
        }

        if (outcome.kind === "ignored") {
            return outcome.result;
        }

        return outcome.result;
    } catch (error) {
        if (isUniqueConstraintError(error)) {
            logger.info(
                { provider, eventId: payload.id },
                "Duplicate /api/payments/webhook event ignored idempotently"
            );
            return {
                received: true,
                status: "DUPLICATE",
                duplicate: true,
                event_id: payload.id,
                reason: "DUPLICATE_WEBHOOK_EVENT"
            };
        }
        throw error;
    }
}
