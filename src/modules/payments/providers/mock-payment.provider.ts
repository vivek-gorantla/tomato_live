import { randomUUID } from "node:crypto";
import { PaymentProviderType } from "../../../generated/prisma/enums.js";
import { PAYMENT_WEBHOOK_EVENT_TYPES } from "../payment.constants.js";
import type { PaymentWebhookPayload } from "../payment.types.js";
import {
    computeWebhookSignature,
    verifyWebhookSignature,
    type SignatureVerificationResult
} from "../webhooks/signature.service.js";
import type {
    CreateMockPaymentEventRequest,
    InitiateProviderPaymentRequest,
    InitiateProviderPaymentResponse,
    PaymentProvider,
    SignedWebhookEvent
} from "./payment-provider.interface.js";

export interface MockPaymentProviderOptions {
    webhookSecret: string;
    simulateInitiationFailure?: () => boolean;
}

export class MockPaymentProvider implements PaymentProvider {
    readonly name = PaymentProviderType.MOCK;
    private readonly webhookSecret: string;
    private readonly simulateInitiationFailure?: () => boolean;

    constructor(options: MockPaymentProviderOptions) {
        this.webhookSecret = options.webhookSecret;
        this.simulateInitiationFailure = options.simulateInitiationFailure;
    }

    async initiatePayment(
        request: InitiateProviderPaymentRequest
    ): Promise<InitiateProviderPaymentResponse> {
        if (this.simulateInitiationFailure?.()) {
            throw new Error("Mock gateway temporarily unreachable");
        }

        const suffix = randomUUID().replace(/-/g, "").slice(0, 16);
        const providerReference = `mock_pay_${suffix}`;

        return {
            providerReference,
            metadata: {
                paymentId: request.paymentId,
                orderId: request.orderId,
                amountPaise: request.amountPaise,
                currency: request.currency
            }
        };
    }

    verifyWebhookSignature(
        rawBody: Buffer,
        signatureHeader: string | undefined
    ): SignatureVerificationResult {
        return verifyWebhookSignature(rawBody, signatureHeader, this.webhookSecret);
    }

    createMockPaymentEvent(
        request: CreateMockPaymentEventRequest
    ): SignedWebhookEvent {
        const eventId = request.eventId ?? `mock_evt_${randomUUID().replace(/-/g, "")}`;
        const isSuccess = request.outcome === "SUCCESS";

        const payload: PaymentWebhookPayload = {
            eventId,
            eventType: isSuccess
                ? PAYMENT_WEBHOOK_EVENT_TYPES.PAYMENT_SUCCEEDED
                : PAYMENT_WEBHOOK_EVENT_TYPES.PAYMENT_FAILED,
            occurredAt: new Date().toISOString(),
            data: {
                providerReference: request.providerReference,
                orderId: request.orderId,
                paymentId: request.paymentId,
                amountPaise: request.amountPaise,
                currency: request.currency,
                ...(isSuccess
                    ? {}
                    : {
                          failureCode: request.failureCode ?? "PAYMENT_DECLINED",
                          failureReason:
                              request.failureReason ?? "Simulated payment failure"
                      })
            }
        };

        const rawBody = Buffer.from(JSON.stringify(payload), "utf8");
        const signature = computeWebhookSignature(rawBody, this.webhookSecret);

        return {
            rawBody,
            payload,
            signature,
            eventId
        };
    }
}
