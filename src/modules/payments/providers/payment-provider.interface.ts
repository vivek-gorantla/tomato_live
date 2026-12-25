import type { PaymentProviderType } from "../../../generated/prisma/enums.js";
import type {
    MockPaymentOutcome,
    PaymentWebhookPayload
} from "../payment.types.js";
import type { SignatureVerificationResult } from "../webhooks/signature.service.js";

export interface InitiateProviderPaymentRequest {
    paymentId: string;
    orderId: string;
    customerId: string;
    amountPaise: number;
    currency: string;
    idempotencyKey: string;
}

export interface InitiateProviderPaymentResponse {
    providerReference: string;
    metadata?: Record<string, unknown>;
}

export interface CreateMockPaymentEventRequest {
    paymentId: string;
    orderId: string;
    providerReference: string;
    amountPaise: number;
    currency: string;
    outcome: MockPaymentOutcome;
    eventId?: string;
    failureCode?: string | null;
    failureReason?: string | null;
}

export interface SignedWebhookEvent {
    rawBody: Buffer;
    payload: PaymentWebhookPayload;
    signature: string;
    eventId: string;
}

/**
 * Provider-agnostic gateway interface so MockPaymentProvider can later be
 * swapped with Razorpay (or another PSP) without rewriting payment business logic.
 */
export interface PaymentProvider {
    readonly name: PaymentProviderType;

    initiatePayment(
        request: InitiateProviderPaymentRequest
    ): Promise<InitiateProviderPaymentResponse>;

    verifyWebhookSignature(
        rawBody: Buffer,
        signatureHeader: string | undefined
    ): SignatureVerificationResult;

    createMockPaymentEvent(
        request: CreateMockPaymentEventRequest
    ): SignedWebhookEvent;
}
