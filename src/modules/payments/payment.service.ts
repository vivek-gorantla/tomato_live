import { createHash } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.js";
import {
    OrderStatus,
    PaymentProviderType,
    PaymentStatus,
    Role
} from "../../generated/prisma/enums.js";
import { env } from "../../config/env.js";
import { prisma } from "../../config/database.js";
import { logger } from "../../config/logger.js";
import { AppError } from "../../shared/errors/app-error.js";
import {
    DEFAULT_PAYMENT_PROVIDER,
    MOCK_SIMULATION_CONFIG,
    PAYMENT_ERROR_CODES,
    PAYMENT_EVENT_ID_HEADER,
    PAYMENT_SIGNATURE_HEADER
} from "./payment.constants.js";
import {
    createPaymentRecordInTx,
    findOrderPaymentsSummaryInTx,
    findPaymentByCustomerIdempotencyKey,
    findPaymentById,
    lockOrderForUpdate,
    markPaymentFailed,
    updatePaymentProviderReference
} from "./payment.repository.js";
import type {
    InitiatePaymentInput,
    InitiatePaymentResult,
    PaymentActor,
    PaymentDetail,
    SimulateMockPaymentInput
} from "./payment.types.js";
import { MockPaymentProvider } from "./providers/mock-payment.provider.js";
import type { PaymentProvider } from "./providers/payment-provider.interface.js";

export type WebhookHttpDispatcher = (request: {
    url: string;
    rawBody: Buffer;
    headers: Record<string, string>;
    timeoutMs: number;
}) => Promise<{ status: number; bodyText: string }>;

const defaultWebhookDispatcher: WebhookHttpDispatcher = async ({
    url,
    rawBody,
    headers,
    timeoutMs
}) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetch(url, {
            method: "POST",
            headers,
            body: new Uint8Array(rawBody),
            signal: controller.signal
        });
        const bodyText = await response.text();
        return { status: response.status, bodyText };
    } finally {
        clearTimeout(timer);
    }
};

export function createDefaultPaymentProvider(): PaymentProvider {
    return new MockPaymentProvider({
        webhookSecret: env.PAYMENT_WEBHOOK_SECRET
    });
}

export const defaultPaymentProvider = createDefaultPaymentProvider();

function isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function computeInitiationRequestHash(input: InitiatePaymentInput): string {
    return createHash("sha256")
        .update(JSON.stringify({ orderId: input.orderId }))
        .digest("hex");
}

function resolveReplayOrConflict(
    existing: PaymentDetail & { requestHash: string },
    requestHash: string
): InitiatePaymentResult {
    if (existing.requestHash !== requestHash) {
        throw new AppError(
            409,
            "Idempotency-Key was already used with a different payment request",
            PAYMENT_ERROR_CODES.IDEMPOTENCY_KEY_CONFLICT
        );
    }

    const { requestHash: _requestHash, ...payment } = existing;
    return { payment, replayed: true };
}

export async function initiatePayment(
    actor: PaymentActor,
    idempotencyKey: string,
    input: InitiatePaymentInput,
    options?: {
        provider?: PaymentProvider;
        currency?: string;
    }
): Promise<InitiatePaymentResult> {
    const provider = options?.provider ?? defaultPaymentProvider;
    const currency = options?.currency ?? env.PAYMENT_CURRENCY;
    const requestHash = computeInitiationRequestHash(input);

    // Fast path for sequential idempotent retries before opening a transaction.
    const existing = await findPaymentByCustomerIdempotencyKey(actor.id, idempotencyKey);
    if (existing) {
        logger.info(
            { customerId: actor.id, paymentId: existing.id, idempotencyKey },
            "Replayed idempotent payment initiation"
        );
        return resolveReplayOrConflict(existing, requestHash);
    }

    let txOutcome:
        | { replayed: true; payment: PaymentDetail }
        | { replayed: false; payment: PaymentDetail };

    try {
        txOutcome = await prisma.$transaction(async (tx) => {
            // Consistent lock ordering: lock orders row before touching payments.
            const order = await lockOrderForUpdate(tx, input.orderId);

            if (!order) {
                throw new AppError(
                    404,
                    "Order not found",
                    PAYMENT_ERROR_CODES.ORDER_NOT_FOUND
                );
            }

            if (order.customerId !== actor.id) {
                logger.warn(
                    {
                        orderId: order.id,
                        actorId: actor.id,
                        actorRole: actor.role
                    },
                    "Security event: unauthorized payment initiation attempt"
                );
                throw new AppError(
                    403,
                    "You do not have permission to pay for this order",
                    PAYMENT_ERROR_CODES.ORDER_FORBIDDEN
                );
            }

            // Re-check idempotency key AFTER acquiring the order lock so concurrent
            // duplicate initiations replay safely instead of failing with PAYMENT_ALREADY_PENDING.
            const existingInTx = await findPaymentByCustomerIdempotencyKey(
                actor.id,
                idempotencyKey,
                tx
            );
            if (existingInTx) {
                return resolveReplayOrConflict(existingInTx, requestHash);
            }

            if (order.status !== OrderStatus.PLACED) {
                throw new AppError(
                    409,
                    `Order in ${order.status} status is not eligible for payment`,
                    PAYMENT_ERROR_CODES.ORDER_NOT_ELIGIBLE_FOR_PAYMENT,
                    { orderId: order.id, orderStatus: order.status }
                );
            }

            if (
                !Number.isSafeInteger(order.totalAmountPaise) ||
                order.totalAmountPaise <= 0
            ) {
                throw new AppError(
                    400,
                    "Order amount must be a positive integer in paise",
                    PAYMENT_ERROR_CODES.INVALID_PAYMENT_AMOUNT
                );
            }

            const existingPayments = await findOrderPaymentsSummaryInTx(tx, order.id);

            if (existingPayments.some((p) => p.status === PaymentStatus.SUCCEEDED)) {
                throw new AppError(
                    409,
                    "Order has already been paid",
                    PAYMENT_ERROR_CODES.ORDER_ALREADY_PAID,
                    { orderId: order.id }
                );
            }

            if (existingPayments.some((p) => p.status === PaymentStatus.PENDING)) {
                throw new AppError(
                    409,
                    "A payment attempt is already pending for this order",
                    PAYMENT_ERROR_CODES.PAYMENT_ALREADY_PENDING,
                    { orderId: order.id }
                );
            }

            const maxAttempt = existingPayments.reduce(
                (max, p) => (p.attemptNumber > max ? p.attemptNumber : max),
                0
            );

            const created = await createPaymentRecordInTx(tx, {
                orderId: order.id,
                customerId: actor.id,
                provider: provider.name ?? DEFAULT_PAYMENT_PROVIDER,
                amountPaise: order.totalAmountPaise,
                currency,
                status: PaymentStatus.PENDING,
                attemptNumber: maxAttempt + 1,
                idempotencyKey,
                requestHash
            });

            return { replayed: false as const, payment: created };
        });
    } catch (error) {
        if (isUniqueConstraintError(error)) {
            const resolved = await findPaymentByCustomerIdempotencyKey(
                actor.id,
                idempotencyKey
            );
            if (resolved) {
                logger.info(
                    { customerId: actor.id, paymentId: resolved.id, idempotencyKey },
                    "Replayed concurrent idempotent payment initiation"
                );
                return resolveReplayOrConflict(resolved, requestHash);
            }

            throw new AppError(
                409,
                "A payment attempt is already being created for this order. Please retry.",
                PAYMENT_ERROR_CODES.PAYMENT_ALREADY_PENDING
            );
        }
        throw error;
    }

    if (txOutcome.replayed) {
        logger.info(
            {
                customerId: actor.id,
                paymentId: txOutcome.payment.id,
                idempotencyKey
            },
            "Replayed concurrent idempotent payment initiation inside transaction"
        );
        return txOutcome;
    }

    const pendingPayment = txOutcome.payment;

    // Call external provider outside the database transaction to avoid holding locks during I/O.
    try {
        const providerResult = await provider.initiatePayment({
            paymentId: pendingPayment.id,
            orderId: pendingPayment.orderId,
            customerId: pendingPayment.customerId,
            amountPaise: pendingPayment.amountPaise,
            currency: pendingPayment.currency,
            idempotencyKey
        });

        const updatedPayment = await updatePaymentProviderReference(
            pendingPayment.id,
            providerResult.providerReference
        );

        logger.info(
            {
                paymentId: updatedPayment.id,
                orderId: updatedPayment.orderId,
                provider: updatedPayment.provider,
                attemptNumber: updatedPayment.attemptNumber,
                amountPaise: updatedPayment.amountPaise,
                currency: updatedPayment.currency
            },
            "Payment initiated"
        );

        return { payment: updatedPayment, replayed: false };
    } catch (error) {
        const failureReason =
            error instanceof Error ? error.message : "Payment provider initiation failed";

        await markPaymentFailed(
            pendingPayment.id,
            "PROVIDER_INITIATION_FAILED",
            failureReason
        );

        logger.error(
            {
                err: error,
                paymentId: pendingPayment.id,
                orderId: pendingPayment.orderId,
                provider: pendingPayment.provider
            },
            "Payment provider initiation failed"
        );

        throw new AppError(
            502,
            "Failed to initiate payment with provider",
            PAYMENT_ERROR_CODES.PROVIDER_INITIATION_FAILED,
            { paymentId: pendingPayment.id }
        );
    }
}

export async function getPaymentById(
    paymentId: string,
    actor: PaymentActor
): Promise<PaymentDetail> {
    const payment = await findPaymentById(paymentId);

    if (!payment) {
        throw new AppError(
            404,
            "Payment not found",
            PAYMENT_ERROR_CODES.PAYMENT_NOT_FOUND
        );
    }

    const canView =
        actor.role === Role.ADMIN ||
        (actor.role === Role.CUSTOMER && payment.customerId === actor.id);

    if (!canView) {
        logger.warn(
            { paymentId, actorId: actor.id, actorRole: actor.role },
            "Security event: unauthorized payment read attempt"
        );
        throw new AppError(
            403,
            "You do not have permission to view this payment",
            PAYMENT_ERROR_CODES.PAYMENT_FORBIDDEN
        );
    }

    return payment;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function simulateMockPayment(
    paymentId: string,
    actor: PaymentActor,
    input: SimulateMockPaymentInput,
    options?: {
        provider?: PaymentProvider;
        webhookUrl?: string;
        dispatchWebhook?: WebhookHttpDispatcher;
    }
): Promise<{
    eventId: string;
    outcome: SimulateMockPaymentInput["outcome"];
    deliveries: Array<{
        attempt: number;
        status: number;
        response: unknown;
    }>;
}> {
    if (env.NODE_ENV === "production" || !env.ENABLE_MOCK_PAYMENTS) {
        throw new AppError(
            403,
            "Mock payment simulation is disabled",
            PAYMENT_ERROR_CODES.MOCK_PAYMENTS_DISABLED
        );
    }

    const provider = options?.provider ?? defaultPaymentProvider;
    const dispatchWebhook = options?.dispatchWebhook ?? defaultWebhookDispatcher;
    const webhookUrl =
        options?.webhookUrl ??
        env.MOCK_PAYMENT_WEBHOOK_URL ??
        `http://127.0.0.1:${env.PORT}/api/v1/payments/webhooks/mock`;

    const payment = await getPaymentById(paymentId, actor);

    if (payment.provider !== PaymentProviderType.MOCK || !payment.providerReference) {
        throw new AppError(
            409,
            "Payment is not eligible for mock webhook simulation",
            PAYMENT_ERROR_CODES.PAYMENT_INVALID_STATE
        );
    }

    const event = provider.createMockPaymentEvent({
        paymentId: payment.id,
        orderId: payment.orderId,
        providerReference: payment.providerReference,
        amountPaise: payment.amountPaise,
        currency: payment.currency,
        outcome: input.outcome,
        failureCode: input.failureCode ?? null,
        failureReason: input.failureReason ?? null
    });

    if (input.delayMs && input.delayMs > 0) {
        await sleep(input.delayMs);
    }

    const signatureHeader = input.invalidSignature
        ? `sha256=${"0".repeat(64)}`
        : event.signature;

    const headers: Record<string, string> = {
        "Content-Type": "application/json",
        [PAYMENT_SIGNATURE_HEADER]: signatureHeader,
        [PAYMENT_EVENT_ID_HEADER]: event.eventId
    };

    const deliveries: Array<{ attempt: number; status: number; response: unknown }> = [];
    const duplicateCount = input.duplicateCount ?? 1;

    for (let deliveryIdx = 1; deliveryIdx <= duplicateCount; deliveryIdx++) {
        let delivered = false;
        let lastError: unknown;

        for (
            let retry = 1;
            retry <= MOCK_SIMULATION_CONFIG.DEFAULT_DELIVERY_RETRIES;
            retry++
        ) {
            try {
                if (input.simulateNetworkFailure && retry < MOCK_SIMULATION_CONFIG.DEFAULT_DELIVERY_RETRIES) {
                    throw new Error("Simulated gateway network timeout");
                }

                const result = await dispatchWebhook({
                    url: webhookUrl,
                    rawBody: event.rawBody,
                    headers,
                    timeoutMs: MOCK_SIMULATION_CONFIG.REQUEST_TIMEOUT_MS
                });

                let parsedResponse: unknown = result.bodyText;
                try {
                    parsedResponse = JSON.parse(result.bodyText);
                } catch {
                    // Preserve non-JSON body text for debugging.
                }

                deliveries.push({
                    attempt: deliveryIdx,
                    status: result.status,
                    response: parsedResponse
                });
                delivered = true;
                break;
            } catch (error) {
                lastError = error;
                logger.warn(
                    {
                        err: error,
                        paymentId: payment.id,
                        eventId: event.eventId,
                        deliveryIdx,
                        retry
                    },
                    "Mock webhook delivery attempt failed"
                );
            }
        }

        if (!delivered) {
            throw new AppError(
                502,
                "Failed to deliver simulated webhook event",
                PAYMENT_ERROR_CODES.MOCK_WEBHOOK_DELIVERY_FAILED,
                {
                    eventId: event.eventId,
                    reason: lastError instanceof Error ? lastError.message : String(lastError)
                }
            );
        }
    }

    return {
        eventId: event.eventId,
        outcome: input.outcome,
        deliveries
    };
}
