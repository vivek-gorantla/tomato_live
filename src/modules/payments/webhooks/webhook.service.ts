import { Prisma } from "../../../generated/prisma/client.js";
import {
    OrderStatus,
    OutboxStatus,
    PaymentStatus,
    WebhookEventStatus
} from "../../../generated/prisma/enums.js";
import { prisma } from "../../../config/database.js";
import { logger } from "../../../config/logger.js";
import { AppError } from "../../../shared/errors/app-error.js";
import { confirmOrderOnPaymentInTx } from "../../orders/order.service.js";
import {
    PAYMENT_ERROR_CODES,
    PAYMENT_EVENTS,
    PAYMENT_WEBHOOK_EVENT_TYPES
} from "../payment.constants.js";
import {
    createWebhookEventInTx,
    findPaymentByProviderReferenceInTx,
    lockOrderForUpdate,
    lockPaymentForUpdate,
    updateWebhookEventInTx
} from "../payment.repository.js";
import { evaluatePaymentTransition } from "../payment.state-machine.js";
import { paymentWebhookPayloadSchema } from "../payment.validation.js";
import type {
    PaymentWebhookPayload,
    WebhookProcessingResult
} from "../payment.types.js";
import type { PaymentProvider } from "../providers/payment-provider.interface.js";
import { defaultPaymentProvider } from "../payment.service.js";

function isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function parseAndValidateWebhookPayload(
    rawBody: Buffer,
    headerEventId: string
): PaymentWebhookPayload {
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

    const result = paymentWebhookPayloadSchema.safeParse(parsedJson);
    if (!result.success) {
        throw new AppError(
            400,
            "Invalid webhook payload structure",
            PAYMENT_ERROR_CODES.WEBHOOK_INVALID_PAYLOAD,
            result.error.flatten()
        );
    }

    if (result.data.eventId !== headerEventId) {
        throw new AppError(
            400,
            "Webhook event ID header does not match payload eventId",
            PAYMENT_ERROR_CODES.WEBHOOK_INVALID_PAYLOAD
        );
    }

    return result.data;
}

export async function processPaymentWebhook(params: {
    rawBody: Buffer;
    signatureHeader: string | undefined;
    eventIdHeader: string | undefined;
    provider?: PaymentProvider;
}): Promise<WebhookProcessingResult> {
    const provider = params.provider ?? defaultPaymentProvider;

    // 1. Validate raw body & signature header BEFORE parsing JSON or touching the DB.
    if (!Buffer.isBuffer(params.rawBody)) {
        throw new AppError(
            400,
            "Raw webhook body is required",
            PAYMENT_ERROR_CODES.WEBHOOK_INVALID_PAYLOAD
        );
    }

    const eventIdHeader = params.eventIdHeader?.trim();
    if (!eventIdHeader) {
        throw new AppError(
            400,
            "Missing required X-Payment-Event-Id header",
            PAYMENT_ERROR_CODES.WEBHOOK_MISSING_HEADERS
        );
    }

    const verification = provider.verifyWebhookSignature(
        params.rawBody,
        params.signatureHeader
    );
    if (!verification.valid) {
        logger.warn(
            {
                provider: provider.name,
                eventId: eventIdHeader,
                reason: verification.reason
            },
            "Security event: rejected payment webhook with invalid signature"
        );
        throw new AppError(
            401,
            "Invalid webhook signature",
            PAYMENT_ERROR_CODES.WEBHOOK_INVALID_SIGNATURE,
            { reason: verification.reason }
        );
    }

    // 2. Parse & validate payload strictly after signature verification succeeds.
    const payload = parseAndValidateWebhookPayload(params.rawBody, eventIdHeader);
    const targetStatus =
        payload.eventType === PAYMENT_WEBHOOK_EVENT_TYPES.PAYMENT_SUCCEEDED
            ? PaymentStatus.SUCCEEDED
            : PaymentStatus.FAILED;

    // 3. Process event atomically with database-level deduplication and consistent lock ordering.
    try {
        return await prisma.$transaction(async (tx) => {
            // Claim webhook event first. Concurrent duplicates block on the unique
            // constraint (provider, providerEventId) until this transaction resolves.
            const webhookEvent = await createWebhookEventInTx(tx, {
                provider: provider.name,
                providerEventId: payload.eventId,
                eventType: payload.eventType,
                payload: payload as unknown as Prisma.InputJsonValue,
                status: WebhookEventStatus.RECEIVED
            });

            const paymentLookup = await findPaymentByProviderReferenceInTx(
                tx,
                provider.name,
                payload.data.providerReference
            );

            if (!paymentLookup) {
                logger.warn(
                    {
                        provider: provider.name,
                        providerEventId: payload.eventId,
                        providerReference: payload.data.providerReference
                    },
                    "Webhook payment reference not found"
                );
                await updateWebhookEventInTx(tx, webhookEvent.id, {
                    status: WebhookEventStatus.IGNORED,
                    processingError: "PAYMENT_NOT_FOUND",
                    processedAt: new Date()
                });
                return {
                    webhookEventId: webhookEvent.id,
                    status: "IGNORED" as const,
                    reason: "PAYMENT_NOT_FOUND"
                };
            }

            // Consistent lock ordering: orders -> payments (matches Orders module).
            const lockedOrder = await lockOrderForUpdate(tx, paymentLookup.orderId);
            const lockedPayment = await lockPaymentForUpdate(tx, paymentLookup.id);

            if (!lockedPayment || !lockedOrder) {
                await updateWebhookEventInTx(tx, webhookEvent.id, {
                    paymentId: paymentLookup.id,
                    status: WebhookEventStatus.IGNORED,
                    processingError: !lockedOrder ? "ORDER_NOT_FOUND" : "PAYMENT_NOT_FOUND",
                    processedAt: new Date()
                });
                return {
                    webhookEventId: webhookEvent.id,
                    status: "IGNORED" as const,
                    reason: !lockedOrder ? "ORDER_NOT_FOUND" : "PAYMENT_NOT_FOUND",
                    paymentId: paymentLookup.id
                };
            }

            // Validate provider event invariants strictly against server-side records.
            let mismatchReason: string | null = null;
            if (payload.data.paymentId && payload.data.paymentId !== lockedPayment.id) {
                mismatchReason = "PAYMENT_ID_MISMATCH";
            } else if (payload.data.orderId !== lockedPayment.orderId) {
                mismatchReason = "ORDER_ID_MISMATCH";
            } else if (payload.data.amountPaise !== lockedPayment.amountPaise) {
                mismatchReason = "AMOUNT_MISMATCH";
            } else if (payload.data.currency !== lockedPayment.currency) {
                mismatchReason = "CURRENCY_MISMATCH";
            }

            if (mismatchReason) {
                logger.warn(
                    {
                        provider: provider.name,
                        providerEventId: payload.eventId,
                        paymentId: lockedPayment.id,
                        orderId: lockedPayment.orderId,
                        reason: mismatchReason
                    },
                    "Security event: ignored webhook failing invariant validation"
                );
                await updateWebhookEventInTx(tx, webhookEvent.id, {
                    paymentId: lockedPayment.id,
                    status: WebhookEventStatus.IGNORED,
                    processingError: mismatchReason,
                    processedAt: new Date()
                });
                return {
                    webhookEventId: webhookEvent.id,
                    status: "IGNORED" as const,
                    reason: mismatchReason,
                    paymentId: lockedPayment.id,
                    orderId: lockedPayment.orderId,
                    paymentStatus: lockedPayment.status
                };
            }

            const transition = evaluatePaymentTransition(lockedPayment.status, targetStatus);
            if (transition.action !== "APPLY") {
                logger.info(
                    {
                        provider: provider.name,
                        providerEventId: payload.eventId,
                        paymentId: lockedPayment.id,
                        currentStatus: lockedPayment.status,
                        targetStatus,
                        reason: transition.reason
                    },
                    "Ignored payment webhook due to current payment state"
                );
                await updateWebhookEventInTx(tx, webhookEvent.id, {
                    paymentId: lockedPayment.id,
                    status: WebhookEventStatus.IGNORED,
                    processingError: transition.reason,
                    processedAt: new Date()
                });
                return {
                    webhookEventId: webhookEvent.id,
                    status: "IGNORED" as const,
                    reason: transition.reason,
                    paymentId: lockedPayment.id,
                    orderId: lockedPayment.orderId,
                    orderStatus: lockedOrder.status,
                    paymentStatus: lockedPayment.status
                };
            }

            if (targetStatus === PaymentStatus.SUCCEEDED) {
                // Never accept a payment if its order is no longer eligible for confirmation.
                if (lockedOrder.status !== OrderStatus.PLACED) {
                    logger.warn(
                        {
                            provider: provider.name,
                            providerEventId: payload.eventId,
                            paymentId: lockedPayment.id,
                            orderId: lockedOrder.id,
                            orderStatus: lockedOrder.status
                        },
                        "Ignored successful payment webhook for ineligible order status"
                    );
                    await updateWebhookEventInTx(tx, webhookEvent.id, {
                        paymentId: lockedPayment.id,
                        status: WebhookEventStatus.IGNORED,
                        processingError: "ORDER_NOT_ELIGIBLE_FOR_CONFIRMATION",
                        processedAt: new Date()
                    });
                    return {
                        webhookEventId: webhookEvent.id,
                        status: "IGNORED" as const,
                        reason: "ORDER_NOT_ELIGIBLE_FOR_CONFIRMATION",
                        paymentId: lockedPayment.id,
                        orderId: lockedOrder.id,
                        orderStatus: lockedOrder.status,
                        paymentStatus: lockedPayment.status
                    };
                }

                const paidAt = new Date();

                // Update payment atomically with CAS guard.
                const paymentUpdate = await tx.payment.updateMany({
                    where: {
                        id: lockedPayment.id,
                        status: PaymentStatus.PENDING
                    },
                    data: {
                        status: PaymentStatus.SUCCEEDED,
                        paidAt,
                        failureCode: null,
                        failureReason: null
                    }
                });

                if (paymentUpdate.count !== 1) {
                    throw new AppError(
                        409,
                        "Payment status was modified concurrently",
                        PAYMENT_ERROR_CODES.PAYMENT_INVALID_STATE
                    );
                }

                // Confirm the order using the existing Orders module transition logic.
                const confirmedOrder = await confirmOrderOnPaymentInTx(tx, {
                    orderId: lockedOrder.id,
                    paymentId: lockedPayment.id,
                    provider: provider.name,
                    providerReference: payload.data.providerReference
                });

                // Insert ORDER_CONFIRMED into the transactional outbox atomically.
                await tx.outboxEvent.create({
                    data: {
                        eventType: PAYMENT_EVENTS.ORDER_CONFIRMED,
                        aggregateId: confirmedOrder.id,
                        payload: {
                            orderId: confirmedOrder.id,
                            paymentId: lockedPayment.id,
                            provider: provider.name,
                            providerReference: payload.data.providerReference,
                            amountPaise: lockedPayment.amountPaise,
                            currency: lockedPayment.currency,
                            paidAt: paidAt.toISOString()
                        },
                        status: OutboxStatus.PENDING
                    }
                });

                await updateWebhookEventInTx(tx, webhookEvent.id, {
                    paymentId: lockedPayment.id,
                    status: WebhookEventStatus.PROCESSED,
                    processingError: null,
                    processedAt: new Date()
                });

                logger.info(
                    {
                        webhookEventId: webhookEvent.id,
                        paymentId: lockedPayment.id,
                        orderId: confirmedOrder.id,
                        provider: provider.name,
                        providerEventId: payload.eventId
                    },
                    "Payment succeeded and order confirmed atomically"
                );

                return {
                    webhookEventId: webhookEvent.id,
                    status: "PROCESSED" as const,
                    paymentId: lockedPayment.id,
                    orderId: confirmedOrder.id,
                    orderStatus: confirmedOrder.status,
                    paymentStatus: PaymentStatus.SUCCEEDED
                };
            }

            // Failed payment: transition payment to FAILED; never confirm the order or emit ORDER_CONFIRMED.
            const failureUpdate = await tx.payment.updateMany({
                where: {
                    id: lockedPayment.id,
                    status: PaymentStatus.PENDING
                },
                data: {
                    status: PaymentStatus.FAILED,
                    failureCode: (payload.data.failureCode ?? "PAYMENT_FAILED").slice(0, 100),
                    failureReason: (payload.data.failureReason ?? "Payment failed").slice(0, 300)
                }
            });

            if (failureUpdate.count !== 1) {
                throw new AppError(
                    409,
                    "Payment status was modified concurrently",
                    PAYMENT_ERROR_CODES.PAYMENT_INVALID_STATE
                );
            }

            await updateWebhookEventInTx(tx, webhookEvent.id, {
                paymentId: lockedPayment.id,
                status: WebhookEventStatus.PROCESSED,
                processingError: null,
                processedAt: new Date()
            });

            logger.info(
                {
                    webhookEventId: webhookEvent.id,
                    paymentId: lockedPayment.id,
                    orderId: lockedPayment.orderId,
                    provider: provider.name,
                    providerEventId: payload.eventId
                },
                "Payment marked FAILED from webhook"
            );

            return {
                webhookEventId: webhookEvent.id,
                status: "PROCESSED" as const,
                paymentId: lockedPayment.id,
                orderId: lockedPayment.orderId,
                orderStatus: lockedOrder.status,
                paymentStatus: PaymentStatus.FAILED
            };
        });
    } catch (error) {
        if (isUniqueConstraintError(error)) {
            logger.info(
                { provider: provider.name, providerEventId: payload.eventId },
                "Duplicate payment webhook event ignored safely"
            );
            return {
                webhookEventId: null,
                status: "DUPLICATE",
                reason: "DUPLICATE_WEBHOOK_EVENT"
            };
        }
        throw error;
    }
}
