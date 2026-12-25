import { Prisma } from "../../generated/prisma/client.js";
import type {
    PaymentProviderType,
    PaymentStatus,
    WebhookEventStatus
} from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { PAYMENT_DETAIL_SELECT } from "./payment.constants.js";
import type { PaymentDetail } from "./payment.types.js";

export interface LockedOrderRow {
    id: string;
    customerId: string;
    totalAmountPaise: number;
    status: string;
}

export interface LockedPaymentRow {
    id: string;
    orderId: string;
    customerId: string;
    provider: PaymentProviderType;
    providerReference: string | null;
    amountPaise: number;
    currency: string;
    status: PaymentStatus;
    attemptNumber: number;
}

export async function findPaymentById(paymentId: string): Promise<PaymentDetail | null> {
    return prisma.payment.findUnique({
        where: { id: paymentId },
        select: PAYMENT_DETAIL_SELECT
    });
}

export async function findPaymentByCustomerIdempotencyKey(
    customerId: string,
    idempotencyKey: string,
    tx?: Prisma.TransactionClient
): Promise<(PaymentDetail & { requestHash: string }) | null> {
    const client = tx ?? prisma;
    return client.payment.findUnique({
        where: {
            customerId_idempotencyKey: {
                customerId,
                idempotencyKey
            }
        },
        select: {
            ...PAYMENT_DETAIL_SELECT,
            requestHash: true
        }
    });
}

export async function findPaymentByProviderReferenceInTx(
    tx: Prisma.TransactionClient,
    provider: PaymentProviderType,
    providerReference: string
): Promise<{ id: string; orderId: string } | null> {
    return tx.payment.findUnique({
        where: {
            provider_providerReference: {
                provider,
                providerReference
            }
        },
        select: {
            id: true,
            orderId: true
        }
    });
}

export async function lockOrderForUpdate(
    tx: Prisma.TransactionClient,
    orderId: string
): Promise<LockedOrderRow | null> {
    const rows = await tx.$queryRaw<LockedOrderRow[]>`
        SELECT "id", "customerId", "totalAmountPaise", "status"
        FROM "orders"
        WHERE "id" = ${orderId}::uuid
        FOR UPDATE
    `;
    return rows[0] ?? null;
}

export async function lockPaymentForUpdate(
    tx: Prisma.TransactionClient,
    paymentId: string
): Promise<LockedPaymentRow | null> {
    const rows = await tx.$queryRaw<LockedPaymentRow[]>`
        SELECT
            "id",
            "orderId",
            "customerId",
            "provider",
            "providerReference",
            "amountPaise",
            "currency",
            "status",
            "attemptNumber"
        FROM "payments"
        WHERE "id" = ${paymentId}::uuid
        FOR UPDATE
    `;
    return rows[0] ?? null;
}

export async function findOrderPaymentsSummaryInTx(
    tx: Prisma.TransactionClient,
    orderId: string
): Promise<Array<{ id: string; status: PaymentStatus; attemptNumber: number }>> {
    return tx.payment.findMany({
        where: { orderId },
        select: {
            id: true,
            status: true,
            attemptNumber: true
        },
        orderBy: { attemptNumber: "desc" }
    });
}

export async function createPaymentRecordInTx(
    tx: Prisma.TransactionClient,
    data: {
        orderId: string;
        customerId: string;
        provider: PaymentProviderType;
        amountPaise: number;
        currency: string;
        status: PaymentStatus;
        attemptNumber: number;
        idempotencyKey: string;
        requestHash: string;
    }
): Promise<PaymentDetail> {
    return tx.payment.create({
        data,
        select: PAYMENT_DETAIL_SELECT
    });
}

export async function updatePaymentProviderReference(
    paymentId: string,
    providerReference: string
): Promise<PaymentDetail> {
    return prisma.payment.update({
        where: { id: paymentId },
        data: { providerReference },
        select: PAYMENT_DETAIL_SELECT
    });
}

export async function markPaymentFailed(
    paymentId: string,
    failureCode: string,
    failureReason: string
): Promise<void> {
    await prisma.payment.updateMany({
        where: {
            id: paymentId,
            status: "PENDING"
        },
        data: {
            status: "FAILED",
            failureCode: failureCode.slice(0, 100),
            failureReason: failureReason.slice(0, 300)
        }
    });
}

export async function createWebhookEventInTx(
    tx: Prisma.TransactionClient,
    data: {
        provider: PaymentProviderType;
        providerEventId: string;
        eventType: string;
        payload: Prisma.InputJsonValue;
        status: WebhookEventStatus;
    }
): Promise<{ id: string }> {
    return tx.paymentWebhookEvent.create({
        data,
        select: { id: true }
    });
}

export async function updateWebhookEventInTx(
    tx: Prisma.TransactionClient,
    webhookEventId: string,
    data: {
        paymentId?: string | null;
        status: WebhookEventStatus;
        processingError?: string | null;
        processedAt?: Date | null;
    }
): Promise<void> {
    await tx.paymentWebhookEvent.update({
        where: { id: webhookEventId },
        data
    });
}
