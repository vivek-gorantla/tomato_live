import { jest } from "@jest/globals";
import { createHash } from "node:crypto";
import {
    OrderStatus,
    PaymentProviderType,
    PaymentStatus,
    Role
} from "../../src/generated/prisma/enums.js";
import { AppError } from "../../src/shared/errors/app-error.js";
import { PAYMENT_ERROR_CODES } from "../../src/modules/payments/payment.constants.js";
import { MockPaymentProvider } from "../../src/modules/payments/providers/mock-payment.provider.js";

const mockPaymentFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockPaymentFindMany = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockPaymentCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockPaymentUpdate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockPaymentUpdateMany = jest.fn<(...args: unknown[]) => Promise<{ count: number }>>();
const mockQueryRaw = jest.fn<(...args: unknown[]) => Promise<unknown>>();

const mockTx = {
    $queryRaw: mockQueryRaw,
    payment: {
        findUnique: mockPaymentFindUnique,
        findMany: mockPaymentFindMany,
        create: mockPaymentCreate
    }
};

jest.unstable_mockModule("../../src/config/database.js", () => ({
    prisma: {
        $transaction: async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx),
        payment: {
            findUnique: mockPaymentFindUnique,
            update: mockPaymentUpdate,
            updateMany: mockPaymentUpdateMany
        }
    }
}));

jest.unstable_mockModule("../../src/config/logger.js", () => ({
    logger: {
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
        debug: jest.fn()
    }
}));

const { getPaymentById, initiatePayment, simulateMockPayment } = await import(
    "../../src/modules/payments/payment.service.js"
);

describe("payment.service (unit)", () => {
    const customerId = "11111111-1111-4111-8111-111111111111";
    const otherCustomerId = "22222222-2222-4222-8222-222222222222";
    const orderId = "33333333-3333-4333-8333-333333333333";
    const paymentId = "44444444-4444-4444-8444-444444444444";
    const webhookSecret = "unit-test-webhook-secret-1234567890-abcdef";
    const requestHash = createHash("sha256")
        .update(JSON.stringify({ orderId }))
        .digest("hex");

    const basePayment = {
        id: paymentId,
        orderId,
        customerId,
        provider: PaymentProviderType.MOCK,
        providerReference: null as string | null,
        amountPaise: 45000,
        currency: "INR",
        status: PaymentStatus.PENDING,
        attemptNumber: 1,
        idempotencyKey: "pay-key-1",
        failureCode: null,
        failureReason: null,
        paidAt: null,
        createdAt: new Date("2026-12-25T10:00:00.000Z"),
        updatedAt: new Date("2026-12-25T10:00:00.000Z")
    };

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("initiates payment using server-side order amount and persists providerReference", async () => {
        const provider = new MockPaymentProvider({ webhookSecret });
        const initiateSpy = jest.spyOn(provider, "initiatePayment");

        mockPaymentFindUnique.mockResolvedValue(null);
        mockQueryRaw.mockResolvedValue([
            {
                id: orderId,
                customerId,
                totalAmountPaise: 45000,
                status: OrderStatus.PLACED
            }
        ]);
        mockPaymentFindMany.mockResolvedValue([]);
        mockPaymentCreate.mockResolvedValue(basePayment);
        mockPaymentUpdate.mockResolvedValue({
            ...basePayment,
            providerReference: "mock_pay_abcdef1234567890"
        });

        const result = await initiatePayment(
            { id: customerId, role: Role.CUSTOMER },
            "pay-key-1",
            { orderId },
            { provider }
        );

        expect(result.replayed).toBe(false);
        expect(result.payment.amountPaise).toBe(45000);
        expect(result.payment.providerReference).toBe("mock_pay_abcdef1234567890");
        expect(mockPaymentCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    amountPaise: 45000,
                    attemptNumber: 1,
                    status: PaymentStatus.PENDING,
                    provider: PaymentProviderType.MOCK
                })
            })
        );
        expect(initiateSpy).toHaveBeenCalledTimes(1);
    });

    it("rejects unauthorized customer and ineligible order status", async () => {
        mockPaymentFindUnique.mockResolvedValue(null);
        mockQueryRaw.mockResolvedValue([
            {
                id: orderId,
                customerId: otherCustomerId,
                totalAmountPaise: 45000,
                status: OrderStatus.PLACED
            }
        ]);

        await expect(
            initiatePayment({ id: customerId, role: Role.CUSTOMER }, "key-a", { orderId })
        ).rejects.toMatchObject({
            statusCode: 403,
            code: PAYMENT_ERROR_CODES.ORDER_FORBIDDEN
        });

        mockQueryRaw.mockResolvedValue([
            {
                id: orderId,
                customerId,
                totalAmountPaise: 45000,
                status: OrderStatus.CANCELLED
            }
        ]);

        await expect(
            initiatePayment({ id: customerId, role: Role.CUSTOMER }, "key-b", { orderId })
        ).rejects.toMatchObject({
            statusCode: 409,
            code: PAYMENT_ERROR_CODES.ORDER_NOT_ELIGIBLE_FOR_PAYMENT
        });
    });

    it("replays idempotent initiation without calling provider and rejects key reuse for another order", async () => {
        const provider = new MockPaymentProvider({ webhookSecret });
        const initiateSpy = jest.spyOn(provider, "initiatePayment");

        mockPaymentFindUnique.mockResolvedValue({
            ...basePayment,
            providerReference: "mock_pay_existing",
            requestHash
        });

        const replayed = await initiatePayment(
            { id: customerId, role: Role.CUSTOMER },
            "pay-key-1",
            { orderId },
            { provider }
        );

        expect(replayed.replayed).toBe(true);
        expect(replayed.payment.providerReference).toBe("mock_pay_existing");
        expect(initiateSpy).not.toHaveBeenCalled();

        await expect(
            initiatePayment(
                { id: customerId, role: Role.CUSTOMER },
                "pay-key-1",
                { orderId: "55555555-5555-4555-8555-555555555555" },
                { provider }
            )
        ).rejects.toMatchObject({
            statusCode: 409,
            code: PAYMENT_ERROR_CODES.IDEMPOTENCY_KEY_CONFLICT
        });
    });

    it("increments attemptNumber after a FAILED attempt and blocks when SUCCEEDED or PENDING", async () => {
        const provider = new MockPaymentProvider({ webhookSecret });
        mockPaymentFindUnique.mockResolvedValue(null);
        mockQueryRaw.mockResolvedValue([
            {
                id: orderId,
                customerId,
                totalAmountPaise: 45000,
                status: OrderStatus.PLACED
            }
        ]);

        mockPaymentFindMany.mockResolvedValue([
            { id: "old-failed", status: PaymentStatus.FAILED, attemptNumber: 1 }
        ]);
        mockPaymentCreate.mockResolvedValue({ ...basePayment, attemptNumber: 2 });
        mockPaymentUpdate.mockResolvedValue({
            ...basePayment,
            attemptNumber: 2,
            providerReference: "mock_pay_attempt_2"
        });

        await initiatePayment(
            { id: customerId, role: Role.CUSTOMER },
            "pay-key-2",
            { orderId },
            { provider }
        );
        expect(mockPaymentCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ attemptNumber: 2 })
            })
        );

        mockPaymentFindMany.mockResolvedValue([
            { id: "paid", status: PaymentStatus.SUCCEEDED, attemptNumber: 1 }
        ]);
        await expect(
            initiatePayment({ id: customerId, role: Role.CUSTOMER }, "pay-key-3", {
                orderId
            })
        ).rejects.toMatchObject({
            statusCode: 409,
            code: PAYMENT_ERROR_CODES.ORDER_ALREADY_PAID
        });

        mockPaymentFindMany.mockResolvedValue([
            { id: "active", status: PaymentStatus.PENDING, attemptNumber: 1 }
        ]);
        await expect(
            initiatePayment({ id: customerId, role: Role.CUSTOMER }, "pay-key-4", {
                orderId
            })
        ).rejects.toMatchObject({
            statusCode: 409,
            code: PAYMENT_ERROR_CODES.PAYMENT_ALREADY_PENDING
        });
    });

    it("marks payment FAILED and throws 502 when provider initiation throws", async () => {
        const failingProvider = new MockPaymentProvider({
            webhookSecret,
            simulateInitiationFailure: () => true
        });
        mockPaymentFindUnique.mockResolvedValue(null);
        mockQueryRaw.mockResolvedValue([
            {
                id: orderId,
                customerId,
                totalAmountPaise: 45000,
                status: OrderStatus.PLACED
            }
        ]);
        mockPaymentFindMany.mockResolvedValue([]);
        mockPaymentCreate.mockResolvedValue(basePayment);
        mockPaymentUpdateMany.mockResolvedValue({ count: 1 });

        await expect(
            initiatePayment(
                { id: customerId, role: Role.CUSTOMER },
                "pay-key-fail",
                { orderId },
                { provider: failingProvider }
            )
        ).rejects.toBeInstanceOf(AppError);

        expect(mockPaymentUpdateMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: paymentId, status: "PENDING" },
                data: expect.objectContaining({
                    status: "FAILED",
                    failureCode: "PROVIDER_INITIATION_FAILED"
                })
            })
        );
    });

    it("enforces ownership in getPaymentById", async () => {
        mockPaymentFindUnique.mockResolvedValue(basePayment);

        const own = await getPaymentById(paymentId, {
            id: customerId,
            role: Role.CUSTOMER
        });
        expect(own.id).toBe(paymentId);

        const admin = await getPaymentById(paymentId, {
            id: otherCustomerId,
            role: Role.ADMIN
        });
        expect(admin.id).toBe(paymentId);

        await expect(
            getPaymentById(paymentId, { id: otherCustomerId, role: Role.CUSTOMER })
        ).rejects.toMatchObject({
            statusCode: 403,
            code: PAYMENT_ERROR_CODES.PAYMENT_FORBIDDEN
        });
    });

    it("supports duplicate deliveries and retry recovery in simulateMockPayment", async () => {
        const provider = new MockPaymentProvider({ webhookSecret });
        const dispatchWebhook = jest.fn<
            (req: {
                url: string;
                rawBody: Buffer;
                headers: Record<string, string>;
                timeoutMs: number;
            }) => Promise<{ status: number; bodyText: string }>
        >();
        dispatchWebhook.mockResolvedValue({
            status: 200,
            bodyText: JSON.stringify({ success: true })
        });

        mockPaymentFindUnique.mockResolvedValue({
            ...basePayment,
            providerReference: "mock_pay_sim"
        });

        const res = await simulateMockPayment(
            paymentId,
            { id: customerId, role: Role.CUSTOMER },
            { outcome: "SUCCESS", duplicateCount: 2, simulateNetworkFailure: true },
            {
                provider,
                webhookUrl: "http://127.0.0.1:9999/api/v1/payments/webhooks/mock",
                dispatchWebhook
            }
        );

        expect(res.deliveries).toHaveLength(2);
        expect(dispatchWebhook).toHaveBeenCalledTimes(2);
        const firstCall = dispatchWebhook.mock.calls[0][0];
        const secondCall = dispatchWebhook.mock.calls[1][0];
        expect(firstCall.headers["x-payment-event-id"]).toBe(
            secondCall.headers["x-payment-event-id"]
        );
    });

    it("replays concurrent duplicate initiation found inside the order-locked transaction", async () => {
        const provider = new MockPaymentProvider({ webhookSecret });
        const initiateSpy = jest.spyOn(provider, "initiatePayment");

        // Fast-path lookup misses; after acquiring order lock, tx lookup sees winner's row.
        mockPaymentFindUnique
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({
                ...basePayment,
                providerReference: "mock_pay_winner",
                requestHash
            });
        mockQueryRaw.mockResolvedValue([
            {
                id: orderId,
                customerId,
                totalAmountPaise: 45000,
                status: OrderStatus.PLACED
            }
        ]);

        const result = await initiatePayment(
            { id: customerId, role: Role.CUSTOMER },
            "pay-key-1",
            { orderId },
            { provider }
        );

        expect(result.replayed).toBe(true);
        expect(result.payment.id).toBe(paymentId);
        expect(mockPaymentCreate).not.toHaveBeenCalled();
        expect(initiateSpy).not.toHaveBeenCalled();
    });
});
