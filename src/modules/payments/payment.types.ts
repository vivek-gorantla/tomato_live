import type {
    PaymentProviderType,
    PaymentStatus,
    Role,
    WebhookEventStatus
} from "../../generated/prisma/enums.js";

export interface PaymentActor {
    id: string;
    role: Role;
}

export interface PaymentDetail {
    id: string;
    orderId: string;
    customerId: string;
    provider: PaymentProviderType;
    providerReference: string | null;
    amountPaise: number;
    currency: string;
    status: PaymentStatus;
    attemptNumber: number;
    idempotencyKey: string;
    failureCode: string | null;
    failureReason: string | null;
    paidAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
}

export interface InitiatePaymentInput {
    orderId: string;
}

export interface InitiatePaymentResult {
    payment: PaymentDetail;
    replayed: boolean;
}

export type MockPaymentOutcome = "SUCCESS" | "FAILED";

export interface SimulateMockPaymentInput {
    outcome: MockPaymentOutcome;
    delayMs?: number;
    duplicateCount?: number;
    invalidSignature?: boolean;
    simulateNetworkFailure?: boolean;
    failureCode?: string;
    failureReason?: string;
}

export interface PaymentWebhookPayload {
    eventId: string;
    eventType: "payment.succeeded" | "payment.failed";
    occurredAt: string;
    data: {
        providerReference: string;
        orderId: string;
        paymentId?: string;
        amountPaise: number;
        currency: string;
        failureCode?: string | null;
        failureReason?: string | null;
    };
}

export interface WebhookProcessingResult {
    webhookEventId: string | null;
    status: "PROCESSED" | "DUPLICATE" | "IGNORED";
    reason?: string;
    paymentId?: string | null;
    orderId?: string | null;
    orderStatus?: string | null;
    paymentStatus?: PaymentStatus | null;
}

export interface PaymentWebhookEventRecord {
    id: string;
    provider: PaymentProviderType;
    providerEventId: string;
    eventType: string;
    paymentId: string | null;
    status: WebhookEventStatus;
    processingError: string | null;
    processedAt: Date | null;
}
