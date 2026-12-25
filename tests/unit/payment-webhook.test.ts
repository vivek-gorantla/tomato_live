import { jest } from "@jest/globals";
import { Prisma } from "../../src/generated/prisma/client.js";
import {
    OrderStatus,
    OutboxStatus,
    PaymentProviderType,
    PaymentStatus,
    WebhookEventStatus
} from "../../src/generated/prisma/enums.js";
import { MockPaymentProvider } from "../../src/modules/payments/providers/mock-payment.provider.js";
import { PAYMENT_EVENTS } from "../../src/modules/payments/payment.constants.js";

const mockWebhookCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockWebhookUpdate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockPaymentFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockPaymentUpdateMany = jest.fn<(...args: unknown[]) => Promise<{ count: number }>>();
const mockOutboxCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockQueryRaw = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockConfirmOrderOnPaymentInTx = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRedisPublish = jest.fn<(...args: unknown[]) => Promise<number>>();

const mockTx = {
    $queryRaw: mockQueryRaw,
    paymentWebhookEvent: {
        create: mockWebhookCreate,
        update: mockWebhookUpdate
    },
    payment: {
        findUnique: mockPaymentFindUnique,
        updateMany: mockPaymentUpdateMany
    },
    outboxEvent: {
        create: mockOutboxCreate
    }
};

jest.unstable_mockModule("../../src/config/database.js", () => ({
    prisma: {
        $transaction: async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)
    }
}));

jest.unstable_mockModule("../../src/config/redis.js", () => ({
    redis: {
        publish: mockRedisPublish
    }
}));

jest.unstable_mockModule("../../src/modules/orders/order.service.js", () => ({
    confirmOrderOnPaymentInTx: mockConfirmOrderOnPaymentInTx
}));

jest.unstable_mockModule("../../src/config/logger.js", () => ({
    logger: {
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
        debug: jest.fn()
    }
}));

const { processPaymentWebhook } = await import(
    "../../src/modules/payments/webhooks/webhook.service.js"
);
const { publishPaymentOutboxEvent } = await import(
    "../../src/modules/payments/payment-events.publisher.js"
);

describe("payment webhook processing & outbox publishing (unit)", () => {
    const secret = "unit-test-webhook-secret-1234567890-abcdef";
    const provider = new MockPaymentProvider({ webhookSecret: secret });
    const paymentId = "11111111-1111-4111-8111-111111111111";
    const orderId = "22222222-2222-4222-8222-222222222222";
    const customerId = "33333333-3333-4333-8333-333333333333";
    const providerReference = "mock_pay_1234567890abcdef";

    function stubLockedOrderAndPayment(
        orderStatus: OrderStatus = OrderStatus.PLACED,
        paymentStatus: PaymentStatus = PaymentStatus.PENDING,
        amountPaise = 25000,
        currency = "INR"
    ): void {
        mockWebhookCreate.mockResolvedValue({ id: "wh-1" });
        mockWebhookUpdate.mockResolvedValue({});
        mockPaymentFindUnique.mockResolvedValue({ id: paymentId, orderId });
        mockQueryRaw
            .mockResolvedValueOnce([
                {
                    id: orderId,
                    customerId,
                    totalAmountPaise: amountPaise,
                    status: orderStatus
                }
            ])
            .mockResolvedValueOnce([
                {
                    id: paymentId,
                    orderId,
                    customerId,
                    provider: PaymentProviderType.MOCK,
                    providerReference,
                    amountPaise,
                    currency,
                    status: paymentStatus,
                    attemptNumber: 1
                }
            ]);
    }

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("rejects invalid signature and missing event id header before touching the DB", async () => {
        const event = provider.createMockPaymentEvent({
            paymentId,
            orderId,
            providerReference,
            amountPaise: 25000,
            currency: "INR",
            outcome: "SUCCESS"
        });

        await expect(
            processPaymentWebhook({
                rawBody: event.rawBody,
                signatureHeader: `sha256=${"0".repeat(64)}`,
                eventIdHeader: event.eventId,
                provider
            })
        ).rejects.toMatchObject({ statusCode: 401 });

        await expect(
            processPaymentWebhook({
                rawBody: event.rawBody,
                signatureHeader: event.signature,
                eventIdHeader: undefined,
                provider
            })
        ).rejects.toMatchObject({ statusCode: 400 });

        expect(mockWebhookCreate).not.toHaveBeenCalled();
    });

    it("confirms order and writes ORDER_CONFIRMED outbox event atomically on valid SUCCESS webhook", async () => {
        stubLockedOrderAndPayment(OrderStatus.PLACED, PaymentStatus.PENDING);
        mockPaymentUpdateMany.mockResolvedValue({ count: 1 });
        mockConfirmOrderOnPaymentInTx.mockResolvedValue({
            id: orderId,
            status: OrderStatus.CONFIRMED,
            customerId,
            totalAmountPaise: 25000
        });
        mockOutboxCreate.mockResolvedValue({ id: "outbox-1" });

        const event = provider.createMockPaymentEvent({
            paymentId,
            orderId,
            providerReference,
            amountPaise: 25000,
            currency: "INR",
            outcome: "SUCCESS"
        });

        const result = await processPaymentWebhook({
            rawBody: event.rawBody,
            signatureHeader: event.signature,
            eventIdHeader: event.eventId,
            provider
        });

        expect(result).toMatchObject({
            status: "PROCESSED",
            paymentId,
            orderId,
            orderStatus: OrderStatus.CONFIRMED,
            paymentStatus: PaymentStatus.SUCCEEDED
        });
        expect(mockConfirmOrderOnPaymentInTx).toHaveBeenCalledTimes(1);
        expect(mockOutboxCreate).toHaveBeenCalledWith({
            data: expect.objectContaining({
                eventType: PAYMENT_EVENTS.ORDER_CONFIRMED,
                aggregateId: orderId,
                status: OutboxStatus.PENDING
            })
        });
        expect(mockWebhookUpdate).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: "wh-1" },
                data: expect.objectContaining({ status: WebhookEventStatus.PROCESSED })
            })
        );
    });

    it("marks payment FAILED without confirming order or creating outbox event", async () => {
        stubLockedOrderAndPayment(OrderStatus.PLACED, PaymentStatus.PENDING);
        mockPaymentUpdateMany.mockResolvedValue({ count: 1 });

        const event = provider.createMockPaymentEvent({
            paymentId,
            orderId,
            providerReference,
            amountPaise: 25000,
            currency: "INR",
            outcome: "FAILED",
            failureCode: "DECLINED",
            failureReason: "Card declined"
        });

        const result = await processPaymentWebhook({
            rawBody: event.rawBody,
            signatureHeader: event.signature,
            eventIdHeader: event.eventId,
            provider
        });

        expect(result).toMatchObject({
            status: "PROCESSED",
            paymentStatus: PaymentStatus.FAILED,
            orderStatus: OrderStatus.PLACED
        });
        expect(mockConfirmOrderOnPaymentInTx).not.toHaveBeenCalled();
        expect(mockOutboxCreate).not.toHaveBeenCalled();
    });

    it("treats P2002 duplicate webhook event safely without updating payment, order, or outbox", async () => {
        mockWebhookCreate.mockRejectedValue(
            new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
                code: "P2002",
                clientVersion: "7.10.1"
            })
        );

        const event = provider.createMockPaymentEvent({
            paymentId,
            orderId,
            providerReference,
            amountPaise: 25000,
            currency: "INR",
            outcome: "SUCCESS"
        });

        const result = await processPaymentWebhook({
            rawBody: event.rawBody,
            signatureHeader: event.signature,
            eventIdHeader: event.eventId,
            provider
        });

        expect(result).toMatchObject({ status: "DUPLICATE" });
        expect(mockPaymentUpdateMany).not.toHaveBeenCalled();
        expect(mockConfirmOrderOnPaymentInTx).not.toHaveBeenCalled();
        expect(mockOutboxCreate).not.toHaveBeenCalled();
    });

    it("ignores mismatched amount, currency, or wrong provider reference without mutating payment/order", async () => {
        stubLockedOrderAndPayment(OrderStatus.PLACED, PaymentStatus.PENDING, 25000, "INR");
        const badAmount = provider.createMockPaymentEvent({
            paymentId,
            orderId,
            providerReference,
            amountPaise: 100,
            currency: "INR",
            outcome: "SUCCESS"
        });

        const amountRes = await processPaymentWebhook({
            rawBody: badAmount.rawBody,
            signatureHeader: badAmount.signature,
            eventIdHeader: badAmount.eventId,
            provider
        });
        expect(amountRes).toMatchObject({ status: "IGNORED", reason: "AMOUNT_MISMATCH" });
        expect(mockPaymentUpdateMany).not.toHaveBeenCalled();
        expect(mockConfirmOrderOnPaymentInTx).not.toHaveBeenCalled();

        jest.clearAllMocks();
        stubLockedOrderAndPayment(OrderStatus.PLACED, PaymentStatus.PENDING, 25000, "INR");
        const badCurrency = provider.createMockPaymentEvent({
            paymentId,
            orderId,
            providerReference,
            amountPaise: 25000,
            currency: "USD",
            outcome: "SUCCESS"
        });
        const currRes = await processPaymentWebhook({
            rawBody: badCurrency.rawBody,
            signatureHeader: badCurrency.signature,
            eventIdHeader: badCurrency.eventId,
            provider
        });
        expect(currRes).toMatchObject({ status: "IGNORED", reason: "CURRENCY_MISMATCH" });

        jest.clearAllMocks();
        mockWebhookCreate.mockResolvedValue({ id: "wh-ref" });
        mockWebhookUpdate.mockResolvedValue({});
        mockPaymentFindUnique.mockResolvedValue(null);
        const badRef = provider.createMockPaymentEvent({
            paymentId,
            orderId,
            providerReference: "mock_pay_unknown",
            amountPaise: 25000,
            currency: "INR",
            outcome: "SUCCESS"
        });
        const refRes = await processPaymentWebhook({
            rawBody: badRef.rawBody,
            signatureHeader: badRef.signature,
            eventIdHeader: badRef.eventId,
            provider
        });
        expect(refRes).toMatchObject({ status: "IGNORED", reason: "PAYMENT_NOT_FOUND" });
    });

    it("never downgrades SUCCEEDED payment and rejects success for ineligible order", async () => {
        stubLockedOrderAndPayment(OrderStatus.CONFIRMED, PaymentStatus.SUCCEEDED);
        const delayedFail = provider.createMockPaymentEvent({
            paymentId,
            orderId,
            providerReference,
            amountPaise: 25000,
            currency: "INR",
            outcome: "FAILED"
        });
        const failRes = await processPaymentWebhook({
            rawBody: delayedFail.rawBody,
            signatureHeader: delayedFail.signature,
            eventIdHeader: delayedFail.eventId,
            provider
        });
        expect(failRes).toMatchObject({
            status: "IGNORED",
            reason: "CANNOT_DOWNGRADE_SUCCEEDED_PAYMENT"
        });
        expect(mockPaymentUpdateMany).not.toHaveBeenCalled();

        jest.clearAllMocks();
        stubLockedOrderAndPayment(OrderStatus.CANCELLED, PaymentStatus.PENDING);
        const lateSuccess = provider.createMockPaymentEvent({
            paymentId,
            orderId,
            providerReference,
            amountPaise: 25000,
            currency: "INR",
            outcome: "SUCCESS"
        });
        const lateRes = await processPaymentWebhook({
            rawBody: lateSuccess.rawBody,
            signatureHeader: lateSuccess.signature,
            eventIdHeader: lateSuccess.eventId,
            provider
        });
        expect(lateRes).toMatchObject({
            status: "IGNORED",
            reason: "ORDER_NOT_ELIGIBLE_FOR_CONFIRMATION"
        });
        expect(mockPaymentUpdateMany).not.toHaveBeenCalled();
        expect(mockOutboxCreate).not.toHaveBeenCalled();
    });

    it("propagates order confirmation error so the transaction rolls back without emitting outbox", async () => {
        stubLockedOrderAndPayment(OrderStatus.PLACED, PaymentStatus.PENDING);
        mockPaymentUpdateMany.mockResolvedValue({ count: 1 });
        mockConfirmOrderOnPaymentInTx.mockRejectedValue(new Error("DB write failure"));

        const event = provider.createMockPaymentEvent({
            paymentId,
            orderId,
            providerReference,
            amountPaise: 25000,
            currency: "INR",
            outcome: "SUCCESS"
        });

        await expect(
            processPaymentWebhook({
                rawBody: event.rawBody,
                signatureHeader: event.signature,
                eventIdHeader: event.eventId,
                provider
            })
        ).rejects.toThrow("DB write failure");

        expect(mockOutboxCreate).not.toHaveBeenCalled();
        expect(mockWebhookUpdate).not.toHaveBeenCalled();
    });

    it("publishes ORDER_CONFIRMED outbox event to Redis with stable eventId envelope", async () => {
        mockRedisPublish.mockResolvedValue(1);

        await publishPaymentOutboxEvent({
            id: "outbox-123",
            eventType: PAYMENT_EVENTS.ORDER_CONFIRMED,
            aggregateId: orderId,
            payload: { orderId, paymentId }
        });

        expect(mockRedisPublish).toHaveBeenCalledWith(
            "events:orders",
            expect.stringContaining('"eventId":"outbox-123"')
        );
    });
});
