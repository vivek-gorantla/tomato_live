import {
    computeWebhookSignature,
    verifyWebhookSignature
} from "../../src/modules/payments/webhooks/signature.service.js";
import { MockPaymentProvider } from "../../src/modules/payments/providers/mock-payment.provider.js";
import { evaluatePaymentTransition } from "../../src/modules/payments/payment.state-machine.js";
import {
    PaymentProviderType,
    PaymentStatus
} from "../../src/generated/prisma/enums.js";
import { PAYMENT_WEBHOOK_EVENT_TYPES } from "../../src/modules/payments/payment.constants.js";

describe("webhook signature verification, mock provider, and payment state machine (unit)", () => {
    const secret = "unit-test-webhook-secret-1234567890-abcdef";
    const samplePayload = JSON.stringify({ eventId: "evt_1", amountPaise: 25000 });
    const rawBody = Buffer.from(samplePayload, "utf8");

    describe("signature.service", () => {
        it("computes deterministic sha256=<hex> signatures and accepts valid raw bytes", () => {
            const sig1 = computeWebhookSignature(rawBody, secret);
            const sig2 = computeWebhookSignature(rawBody, secret);

            expect(sig1).toBe(sig2);
            expect(sig1).toMatch(/^sha256=[0-9a-f]{64}$/);
            expect(verifyWebhookSignature(rawBody, sig1, secret)).toEqual({
                valid: true
            });
        });

        it("rejects missing, malformed, and wrong-secret signatures", () => {
            const validSig = computeWebhookSignature(rawBody, secret);

            expect(verifyWebhookSignature(rawBody, undefined, secret)).toEqual({
                valid: false,
                reason: "MISSING_SIGNATURE"
            });
            expect(verifyWebhookSignature(rawBody, "   ", secret)).toEqual({
                valid: false,
                reason: "MISSING_SIGNATURE"
            });
            expect(verifyWebhookSignature(rawBody, "md5=abc123", secret)).toEqual({
                valid: false,
                reason: "MALFORMED_SIGNATURE"
            });
            expect(verifyWebhookSignature(rawBody, "sha256=not-hex", secret)).toEqual({
                valid: false,
                reason: "MALFORMED_SIGNATURE"
            });
            expect(
                verifyWebhookSignature(rawBody, validSig.toUpperCase(), secret)
            ).toEqual({
                valid: false,
                reason: "MALFORMED_SIGNATURE"
            });
            expect(
                verifyWebhookSignature(rawBody, `sha256=${"a".repeat(63)}`, secret)
            ).toEqual({
                valid: false,
                reason: "MALFORMED_SIGNATURE"
            });
            expect(
                verifyWebhookSignature(rawBody, validSig, "different-secret-0987654321")
            ).toEqual({
                valid: false,
                reason: "INVALID_SIGNATURE"
            });
        });

        it("rejects raw body modified by even a single whitespace byte", () => {
            const validSig = computeWebhookSignature(rawBody, secret);
            const modifiedBody = Buffer.from(
                '{ "eventId": "evt_1", "amountPaise": 25000 }',
                "utf8"
            );

            expect(verifyWebhookSignature(modifiedBody, validSig, secret)).toEqual({
                valid: false,
                reason: "INVALID_SIGNATURE"
            });
        });

        it("rejects non-Buffer input cleanly", () => {
            const validSig = computeWebhookSignature(rawBody, secret);
            expect(
                verifyWebhookSignature(
                    samplePayload as unknown as Buffer,
                    validSig,
                    secret
                )
            ).toEqual({
                valid: false,
                reason: "INVALID_RAW_BODY"
            });
        });
    });

    describe("MockPaymentProvider", () => {
        it("initiates payment with unique reference and supports simulated initiation failure", async () => {
            const provider = new MockPaymentProvider({ webhookSecret: secret });

            const first = await provider.initiatePayment({
                paymentId: "11111111-1111-4111-8111-111111111111",
                orderId: "22222222-2222-4222-8222-222222222222",
                customerId: "33333333-3333-4333-8333-333333333333",
                amountPaise: 30000,
                currency: "INR",
                idempotencyKey: "pay-key-1"
            });
            const second = await provider.initiatePayment({
                paymentId: "44444444-4444-4444-8444-444444444444",
                orderId: "22222222-2222-4222-8222-222222222222",
                customerId: "33333333-3333-4333-8333-333333333333",
                amountPaise: 30000,
                currency: "INR",
                idempotencyKey: "pay-key-2"
            });

            expect(provider.name).toBe(PaymentProviderType.MOCK);
            expect(first.providerReference).toMatch(/^mock_pay_[0-9a-f]{16}$/);
            expect(first.providerReference).not.toBe(second.providerReference);

            const failingProvider = new MockPaymentProvider({
                webhookSecret: secret,
                simulateInitiationFailure: () => true
            });
            await expect(
                failingProvider.initiatePayment({
                    paymentId: "11111111-1111-4111-8111-111111111111",
                    orderId: "22222222-2222-4222-8222-222222222222",
                    customerId: "33333333-3333-4333-8333-333333333333",
                    amountPaise: 30000,
                    currency: "INR",
                    idempotencyKey: "pay-key-3"
                })
            ).rejects.toThrow("Mock gateway temporarily unreachable");
        });

        it("creates signed SUCCESS and FAILED webhook events that verify against rawBody", () => {
            const provider = new MockPaymentProvider({ webhookSecret: secret });

            const successEvent = provider.createMockPaymentEvent({
                paymentId: "11111111-1111-4111-8111-111111111111",
                orderId: "22222222-2222-4222-8222-222222222222",
                providerReference: "mock_pay_1234567890abcdef",
                amountPaise: 25000,
                currency: "INR",
                outcome: "SUCCESS"
            });

            expect(successEvent.payload.eventType).toBe(
                PAYMENT_WEBHOOK_EVENT_TYPES.PAYMENT_SUCCEEDED
            );
            expect(
                provider.verifyWebhookSignature(
                    successEvent.rawBody,
                    successEvent.signature
                )
            ).toEqual({ valid: true });

            const failedEvent = provider.createMockPaymentEvent({
                paymentId: "11111111-1111-4111-8111-111111111111",
                orderId: "22222222-2222-4222-8222-222222222222",
                providerReference: "mock_pay_1234567890abcdef",
                amountPaise: 25000,
                currency: "INR",
                outcome: "FAILED",
                failureCode: "CARD_DECLINED",
                failureReason: "Insufficient funds"
            });

            expect(failedEvent.payload.eventType).toBe(
                PAYMENT_WEBHOOK_EVENT_TYPES.PAYMENT_FAILED
            );
            expect(failedEvent.payload.data.failureCode).toBe("CARD_DECLINED");
            expect(
                provider.verifyWebhookSignature(
                    failedEvent.rawBody,
                    failedEvent.signature
                )
            ).toEqual({ valid: true });
        });
    });

    describe("payment.state-machine", () => {
        it("allows PENDING -> SUCCEEDED and PENDING -> FAILED", () => {
            expect(
                evaluatePaymentTransition(PaymentStatus.PENDING, PaymentStatus.SUCCEEDED)
            ).toEqual({ action: "APPLY", nextStatus: PaymentStatus.SUCCEEDED });

            expect(
                evaluatePaymentTransition(PaymentStatus.PENDING, PaymentStatus.FAILED)
            ).toEqual({ action: "APPLY", nextStatus: PaymentStatus.FAILED });
        });

        it("treats duplicate terminal events as NOOP and refuses downgrades or overwrites", () => {
            expect(
                evaluatePaymentTransition(PaymentStatus.SUCCEEDED, PaymentStatus.SUCCEEDED)
            ).toEqual({ action: "NOOP", reason: "ALREADY_IN_TARGET_STATE" });

            expect(
                evaluatePaymentTransition(PaymentStatus.FAILED, PaymentStatus.FAILED)
            ).toEqual({ action: "NOOP", reason: "ALREADY_IN_TARGET_STATE" });

            expect(
                evaluatePaymentTransition(PaymentStatus.SUCCEEDED, PaymentStatus.FAILED)
            ).toEqual({
                action: "IGNORE",
                reason: "CANNOT_DOWNGRADE_SUCCEEDED_PAYMENT"
            });

            expect(
                evaluatePaymentTransition(PaymentStatus.FAILED, PaymentStatus.SUCCEEDED)
            ).toEqual({ action: "IGNORE", reason: "PAYMENT_ALREADY_FAILED" });
        });
    });
});
