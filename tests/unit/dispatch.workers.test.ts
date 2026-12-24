import { jest } from "@jest/globals";
import { OutboxStatus } from "../../src/generated/prisma/enums.js";
import {
    DISPATCH_EVENTS,
    DISPATCH_RETRY_CONFIG
} from "../../src/modules/dispatch/dispatch.constants.js";

const mockDispatchOrder = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockExpireDeliveryOffer = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockEnqueueDispatchOrder = jest.fn<(...args: unknown[]) => Promise<void>>();
const mockGetJobs = jest.fn<(...args: unknown[]) => Promise<Array<{ data?: { orderId?: string } }>>>();
const mockEnqueueOfferExpiry = jest.fn<(...args: unknown[]) => Promise<void>>();
const mockQueryRaw = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOutboxUpdate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOutboxFindMany = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOfferFindMany = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOrderFindMany = jest.fn<(...args: unknown[]) => Promise<unknown>>();

jest.unstable_mockModule("../../src/modules/dispatch/dispatch.engine.js", () => ({
    dispatchOrder: mockDispatchOrder
}));

jest.unstable_mockModule("../../src/modules/dispatch/delivery-offer.service.js", () => ({
    expireDeliveryOffer: mockExpireDeliveryOffer
}));

jest.unstable_mockModule("../../src/modules/dispatch/queues/dispatch.queue.js", () => ({
    computeNoRiderRetryDelayMs: (attempt: number) => {
        const exponent = Math.max(0, attempt - 1);
        return Math.min(
            DISPATCH_RETRY_CONFIG.NO_RIDER_INITIAL_DELAY_MS * Math.pow(2, exponent),
            DISPATCH_RETRY_CONFIG.NO_RIDER_MAX_DELAY_MS
        );
    },
    enqueueDispatchOrder: mockEnqueueDispatchOrder,
    getDispatchQueue: () => ({ getJobs: mockGetJobs }),
    closeDispatchQueue: jest.fn()
}));

jest.unstable_mockModule("../../src/modules/dispatch/queues/expiry.queue.js", () => ({
    enqueueOfferExpiry: mockEnqueueOfferExpiry,
    closeExpiryQueue: jest.fn()
}));

jest.unstable_mockModule("../../src/config/database.js", () => ({
    prisma: {
        $transaction: async (fn: (tx: { $queryRaw: typeof mockQueryRaw }) => Promise<unknown>) =>
            fn({ $queryRaw: mockQueryRaw }),
        outboxEvent: {
            update: mockOutboxUpdate,
            findMany: mockOutboxFindMany
        },
        deliveryOffer: {
            findMany: mockOfferFindMany
        },
        order: {
            findMany: mockOrderFindMany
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

const { handleDispatchJob } = await import(
    "../../src/modules/dispatch/workers/dispatch.worker.js"
);
const { processOutboxBatch, publishOutboxEvent } = await import(
    "../../src/modules/dispatch/workers/outbox.worker.js"
);
const { runReconciliationSweep } = await import(
    "../../src/modules/dispatch/workers/reconcile.worker.js"
);

describe("dispatch workers (unit)", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe("handleDispatchJob", () => {
        it("schedules exponential backoff retry on NO_ELIGIBLE_RIDERS", async () => {
            mockDispatchOrder.mockResolvedValue({
                dispatched: false,
                reason: "NO_ELIGIBLE_RIDERS"
            });

            await handleDispatchJob({ orderId: "order-1", attempt: 1 });

            expect(mockEnqueueDispatchOrder).toHaveBeenCalledWith("order-1", {
                attempt: 2,
                delayMs: DISPATCH_RETRY_CONFIG.NO_RIDER_INITIAL_DELAY_MS,
                jobId: expect.stringMatching(/^dispatch-order-1-retry-2-\d+$/)
            });

            jest.clearAllMocks();
            mockDispatchOrder.mockResolvedValue({
                dispatched: false,
                reason: "NO_ELIGIBLE_RIDERS"
            });

            await handleDispatchJob({ orderId: "order-1", attempt: 5 });

            expect(mockEnqueueDispatchOrder).toHaveBeenCalledWith("order-1", {
                attempt: 6,
                delayMs: DISPATCH_RETRY_CONFIG.NO_RIDER_MAX_DELAY_MS,
                jobId: expect.stringMatching(/^dispatch-order-1-retry-6-\d+$/)
            });
        });

        it("stops scheduling retries at MAX_DISPATCH_ATTEMPTS or when dispatched", async () => {
            mockDispatchOrder.mockResolvedValue({
                dispatched: false,
                reason: "NO_ELIGIBLE_RIDERS"
            });
            await handleDispatchJob({
                orderId: "order-1",
                attempt: DISPATCH_RETRY_CONFIG.MAX_DISPATCH_ATTEMPTS
            });
            expect(mockEnqueueDispatchOrder).not.toHaveBeenCalled();

            mockDispatchOrder.mockResolvedValue({
                dispatched: true,
                offer: { id: "offer-1" }
            });
            await handleDispatchJob({ orderId: "order-1", attempt: 1 });
            expect(mockEnqueueDispatchOrder).not.toHaveBeenCalled();
        });
    });

    describe("outbox worker", () => {
        it("routes ORDER_READY_FOR_PICKUP, REDISPATCH_ORDER, and OFFER_CREATED events", async () => {
            const expiresIso = "2026-12-24T12:00:00.000Z";

            await publishOutboxEvent({
                id: "ev-1",
                eventType: DISPATCH_EVENTS.ORDER_READY_FOR_PICKUP,
                aggregateId: "order-1",
                payload: { orderId: "order-1" },
                attempts: 1
            });
            expect(mockEnqueueDispatchOrder).toHaveBeenCalledWith("order-1", {
                jobId: "outbox-ev-1"
            });

            await publishOutboxEvent({
                id: "ev-2",
                eventType: DISPATCH_EVENTS.REDISPATCH_ORDER,
                aggregateId: "order-2",
                payload: { orderId: "order-2", reason: "OFFER_REJECTED" },
                attempts: 1
            });
            expect(mockEnqueueDispatchOrder).toHaveBeenCalledWith("order-2", {
                jobId: "outbox-ev-2"
            });

            await publishOutboxEvent({
                id: "ev-3",
                eventType: DISPATCH_EVENTS.OFFER_CREATED,
                aggregateId: "offer-3",
                payload: { offerId: "offer-3", expiresAt: expiresIso },
                attempts: 1
            });
            expect(mockEnqueueOfferExpiry).toHaveBeenCalledWith(
                "offer-3",
                new Date(expiresIso)
            );

            await expect(
                publishOutboxEvent({
                    id: "ev-bad",
                    eventType: DISPATCH_EVENTS.OFFER_CREATED,
                    aggregateId: "offer-bad",
                    payload: {},
                    attempts: 1
                })
            ).rejects.toThrow("missing expiresAt");
        });

        it("marks succeeded events PUBLISHED, retries transient failures, and marks exhausted events FAILED", async () => {
            mockQueryRaw.mockResolvedValue([
                {
                    id: "ev-ok",
                    eventType: DISPATCH_EVENTS.ORDER_READY_FOR_PICKUP,
                    aggregateId: "order-ok",
                    payload: { orderId: "order-ok" },
                    attempts: 1
                },
                {
                    id: "ev-retry",
                    eventType: DISPATCH_EVENTS.REDISPATCH_ORDER,
                    aggregateId: "order-retry",
                    payload: { orderId: "order-retry" },
                    attempts: 2
                },
                {
                    id: "ev-dead",
                    eventType: "UNKNOWN_EVENT",
                    aggregateId: "order-dead",
                    payload: {},
                    attempts: DISPATCH_RETRY_CONFIG.OUTBOX_MAX_ATTEMPTS
                }
            ]);

            mockEnqueueDispatchOrder
                .mockResolvedValueOnce(undefined)
                .mockRejectedValueOnce(new Error("Redis unavailable"));
            mockOutboxUpdate.mockResolvedValue({});

            const stats = await processOutboxBatch(10);
            expect(stats).toEqual({ claimed: 3, published: 1, failed: 2 });

            expect(mockOutboxUpdate).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: { id: "ev-ok" },
                    data: expect.objectContaining({ status: OutboxStatus.PUBLISHED })
                })
            );
            expect(mockOutboxUpdate).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: { id: "ev-retry" },
                    data: expect.objectContaining({
                        status: OutboxStatus.PENDING,
                        lastError: "Redis unavailable"
                    })
                })
            );
            expect(mockOutboxUpdate).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: { id: "ev-dead" },
                    data: expect.objectContaining({ status: OutboxStatus.FAILED })
                })
            );
        });
    });

    describe("reconciliation sweep", () => {
        it("expires overdue offers and requeues stuck orders without pending outbox events", async () => {
            const now = new Date("2026-12-24T12:00:00.000Z");
            mockOfferFindMany.mockResolvedValue([{ id: "offer-1" }, { id: "offer-2" }]);
            mockExpireDeliveryOffer
                .mockResolvedValueOnce({ expired: true, orderId: "order-1" })
                .mockResolvedValueOnce({ expired: false });

            mockOrderFindMany.mockResolvedValue([
                { id: "order-stuck" },
                { id: "order-has-outbox" },
                { id: "order-has-delayed-job" }
            ]);
            mockOutboxFindMany.mockResolvedValue([{ aggregateId: "order-has-outbox" }]);
            mockGetJobs.mockResolvedValue([
                { data: { orderId: "order-has-delayed-job" } }
            ]);
            mockEnqueueDispatchOrder.mockResolvedValue(undefined);

            const stats = await runReconciliationSweep(now);

            expect(stats).toEqual({
                expiredOffersProcessed: 1,
                ordersRequeued: 1
            });
            expect(mockEnqueueDispatchOrder).toHaveBeenCalledTimes(1);
            expect(mockEnqueueDispatchOrder).toHaveBeenCalledWith(
                "order-stuck",
                expect.objectContaining({
                    jobId: expect.stringMatching(/^reconcile-order-stuck-\d+$/)
                })
            );
        });
    });
});
