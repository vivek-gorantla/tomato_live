import { jest } from "@jest/globals";
import {
    DeliveryOfferStatus,
    OrderStatus,
    OutboxStatus,
    RiderStatus,
    Role
} from "../../src/generated/prisma/enums.js";
import { Prisma } from "../../src/generated/prisma/client.js";
import {
    DISPATCH_ERROR_CODES,
    DISPATCH_EVENTS
} from "../../src/modules/dispatch/dispatch.constants.js";
import { RIDER_ERROR_CODES } from "../../src/modules/riders/rider.constants.js";

const mockQueryRaw = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOfferFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOfferFindFirst = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOfferUpdateMany = jest.fn<(...args: unknown[]) => Promise<{ count: number }>>();
const mockOfferCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOrderFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOrderCount = jest.fn<(...args: unknown[]) => Promise<number>>();
const mockOrderUpdateMany = jest.fn<(...args: unknown[]) => Promise<{ count: number }>>();
const mockOrderHistoryCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRiderProfileFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOutboxCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockIsRiderEligibleForDelivery = jest.fn<(...args: unknown[]) => Promise<unknown>>();

const mockTx = {
    $queryRaw: mockQueryRaw,
    deliveryOffer: {
        findUnique: mockOfferFindUnique,
        findFirst: mockOfferFindFirst,
        updateMany: mockOfferUpdateMany,
        create: mockOfferCreate
    },
    order: {
        findUnique: mockOrderFindUnique,
        count: mockOrderCount,
        updateMany: mockOrderUpdateMany
    },
    orderStatusHistory: {
        create: mockOrderHistoryCreate
    },
    riderProfile: {
        findUnique: mockRiderProfileFindUnique
    },
    outboxEvent: {
        create: mockOutboxCreate
    }
};

jest.unstable_mockModule("../../src/config/database.js", () => ({
    prisma: {
        deliveryOffer: {
            findUnique: mockOfferFindUnique
        },
        $transaction: async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)
    }
}));

const mockEnsureDeliveryAssignedInTx = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockPublishDeliveryLifecycleUpdateSafely = jest.fn<(...args: unknown[]) => Promise<void>>();

jest.unstable_mockModule("../../src/modules/tracking/delivery.service.js", () => ({
    ensureDeliveryAssignedInTx: mockEnsureDeliveryAssignedInTx,
    publishDeliveryLifecycleUpdateSafely: mockPublishDeliveryLifecycleUpdateSafely
}));

jest.unstable_mockModule("../../src/modules/riders/rider.service.js", () => ({
    isRiderEligibleForDelivery: mockIsRiderEligibleForDelivery
}));

jest.unstable_mockModule("../../src/config/logger.js", () => ({
    logger: {
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
        debug: jest.fn()
    }
}));

const {
    acceptDeliveryOffer,
    createDeliveryOffer,
    expireDeliveryOffer,
    rejectDeliveryOffer
} = await import("../../src/modules/dispatch/delivery-offer.service.js");

describe("delivery-offer service (unit)", () => {
    const riderActor = { id: "rider-user-1", role: Role.RIDER };
    const offerId = "offer-1";
    const orderId = "order-1";

    beforeEach(() => {
        jest.clearAllMocks();
        mockQueryRaw.mockResolvedValue([{ id: "locked" }]);
        mockEnsureDeliveryAssignedInTx.mockResolvedValue({
            delivery: { id: "del-1", status: "ASSIGNED" },
            previousRiderProfileId: null
        });
        mockPublishDeliveryLifecycleUpdateSafely.mockResolvedValue(undefined);
    });

    it("createDeliveryOffer writes OFFER_CREATED outbox event in same transaction", async () => {
        mockIsRiderEligibleForDelivery.mockResolvedValue({ eligible: true, availableCapacity: 2 });
        mockOrderFindUnique.mockResolvedValue({
            id: orderId,
            status: OrderStatus.READY_FOR_PICKUP,
            riderId: null
        });
        mockOrderCount.mockResolvedValue(0);
        mockOfferUpdateMany.mockResolvedValue({ count: 0 });
        mockOfferFindFirst.mockResolvedValue(null);

        const expiresAt = new Date(Date.now() + 30_000);
        mockOfferCreate.mockResolvedValue({
            id: offerId,
            orderId,
            riderId: riderActor.id,
            status: DeliveryOfferStatus.PENDING,
            expiresAt
        });
        mockOutboxCreate.mockResolvedValue({});

        const result = await createDeliveryOffer({ orderId, riderId: riderActor.id });

        expect(result.status).toBe(DeliveryOfferStatus.PENDING);
        expect(mockQueryRaw).toHaveBeenCalledTimes(2);
        expect(mockOutboxCreate).toHaveBeenCalledWith({
            data: {
                eventType: DISPATCH_EVENTS.OFFER_CREATED,
                aggregateId: offerId,
                payload: {
                    offerId,
                    orderId,
                    riderId: riderActor.id,
                    expiresAt: expiresAt.toISOString()
                },
                status: OutboxStatus.PENDING
            }
        });
    });

    it("rejectDeliveryOffer enforces role and ownership", async () => {
        await expect(
            rejectDeliveryOffer({ offerId, actor: { id: "cust-1", role: Role.CUSTOMER } })
        ).rejects.toMatchObject({
            statusCode: 403,
            code: RIDER_ERROR_CODES.UNAUTHORIZED_RIDER
        });

        mockOfferFindUnique.mockResolvedValueOnce(null);
        await expect(
            rejectDeliveryOffer({ offerId, actor: riderActor })
        ).rejects.toMatchObject({
            statusCode: 404,
            code: DISPATCH_ERROR_CODES.OFFER_NOT_FOUND
        });

        mockOfferFindUnique.mockResolvedValueOnce({
            id: offerId,
            orderId,
            riderId: "other-rider"
        });
        await expect(
            rejectDeliveryOffer({ offerId, actor: riderActor })
        ).rejects.toMatchObject({
            statusCode: 403,
            code: RIDER_ERROR_CODES.UNAUTHORIZED_RIDER
        });
    });

    it("rejectDeliveryOffer marks PENDING offer REJECTED and enqueues REDISPATCH_ORDER", async () => {
        const futureExpiry = new Date(Date.now() + 30_000);
        mockOfferFindUnique
            .mockResolvedValueOnce({ id: offerId, orderId, riderId: riderActor.id })
            .mockResolvedValueOnce({
                id: offerId,
                orderId,
                riderId: riderActor.id,
                status: DeliveryOfferStatus.PENDING,
                expiresAt: futureExpiry
            });
        mockOfferUpdateMany.mockResolvedValue({ count: 1 });
        mockOutboxCreate.mockResolvedValue({});

        const result = await rejectDeliveryOffer({ offerId, actor: riderActor });

        expect(result.offer).toMatchObject({
            id: offerId,
            orderId,
            riderId: riderActor.id,
            status: DeliveryOfferStatus.REJECTED
        });
        expect(result.offer.respondedAt).toBeInstanceOf(Date);
        expect(mockQueryRaw).toHaveBeenCalledTimes(2);
        expect(mockOrderUpdateMany).not.toHaveBeenCalled();
        expect(mockOutboxCreate).toHaveBeenCalledWith({
            data: {
                eventType: DISPATCH_EVENTS.REDISPATCH_ORDER,
                aggregateId: orderId,
                payload: { orderId, reason: "OFFER_REJECTED" },
                status: OutboxStatus.PENDING
            }
        });
    });

    it("rejectDeliveryOffer expires overdue offer, queues REDISPATCH_ORDER, and throws 409 OFFER_EXPIRED", async () => {
        mockOfferFindUnique
            .mockResolvedValueOnce({ id: offerId, orderId, riderId: riderActor.id })
            .mockResolvedValueOnce({
                id: offerId,
                orderId,
                riderId: riderActor.id,
                status: DeliveryOfferStatus.PENDING,
                expiresAt: new Date(Date.now() - 5_000)
            });
        mockOfferUpdateMany.mockResolvedValue({ count: 1 });
        mockOutboxCreate.mockResolvedValue({});

        await expect(
            rejectDeliveryOffer({ offerId, actor: riderActor })
        ).rejects.toMatchObject({
            statusCode: 409,
            code: DISPATCH_ERROR_CODES.OFFER_EXPIRED
        });

        expect(mockOutboxCreate).toHaveBeenCalledWith({
            data: {
                eventType: DISPATCH_EVENTS.REDISPATCH_ORDER,
                aggregateId: orderId,
                payload: { orderId, reason: "OFFER_EXPIRED" },
                status: OutboxStatus.PENDING
            }
        });
    });

    it("acceptDeliveryOffer queues REDISPATCH_ORDER on overdue offer and maps P2002 to ORDER_ALREADY_ASSIGNED", async () => {
        mockOfferFindUnique
            .mockResolvedValueOnce({ id: offerId, orderId, riderId: riderActor.id })
            .mockResolvedValueOnce({
                id: offerId,
                orderId,
                riderId: riderActor.id,
                status: DeliveryOfferStatus.PENDING,
                expiresAt: new Date(Date.now() - 5_000)
            });
        mockOfferUpdateMany.mockResolvedValue({ count: 1 });
        mockOutboxCreate.mockResolvedValue({});

        await expect(
            acceptDeliveryOffer({ offerId, actor: riderActor })
        ).rejects.toMatchObject({
            statusCode: 409,
            code: DISPATCH_ERROR_CODES.OFFER_EXPIRED
        });
        expect(mockOutboxCreate).toHaveBeenCalledWith({
            data: {
                eventType: DISPATCH_EVENTS.REDISPATCH_ORDER,
                aggregateId: orderId,
                payload: { orderId, reason: "OFFER_EXPIRED" },
                status: OutboxStatus.PENDING
            }
        });

        jest.clearAllMocks();
        mockQueryRaw.mockResolvedValue([{ id: "locked" }]);
        mockOfferFindUnique
            .mockResolvedValueOnce({ id: offerId, orderId, riderId: riderActor.id })
            .mockResolvedValueOnce({
                id: offerId,
                orderId,
                riderId: riderActor.id,
                status: DeliveryOfferStatus.PENDING,
                expiresAt: new Date(Date.now() + 30_000)
            });
        mockOrderFindUnique.mockResolvedValue({
            id: orderId,
            status: OrderStatus.READY_FOR_PICKUP,
            riderId: null
        });
        mockRiderProfileFindUnique.mockResolvedValue({
            id: "profile-1",
            status: RiderStatus.AVAILABLE
        });
        mockOrderCount.mockResolvedValue(0);
        mockOfferUpdateMany.mockRejectedValue(
            new Prisma.PrismaClientKnownRequestError("Unique violation", {
                code: "P2002",
                clientVersion: "7.10.1"
            })
        );

        await expect(
            acceptDeliveryOffer({ offerId, actor: riderActor })
        ).rejects.toMatchObject({
            statusCode: 409,
            code: DISPATCH_ERROR_CODES.ORDER_ALREADY_ASSIGNED
        });
    });

    it("expireDeliveryOffer is idempotent and enqueues REDISPATCH_ORDER only when expiring PENDING overdue offer", async () => {
        // Missing offer
        mockOfferFindUnique.mockResolvedValueOnce(null);
        expect(await expireDeliveryOffer(offerId)).toEqual({ expired: false });

        // Already ACCEPTED
        mockOfferFindUnique
            .mockResolvedValueOnce({ id: offerId, orderId, riderId: riderActor.id })
            .mockResolvedValueOnce({
                id: offerId,
                orderId,
                status: DeliveryOfferStatus.ACCEPTED,
                expiresAt: new Date(Date.now() - 5_000)
            });
        expect(await expireDeliveryOffer(offerId)).toEqual({ expired: false });
        expect(mockOutboxCreate).not.toHaveBeenCalled();

        // Not yet expired
        mockOfferFindUnique
            .mockResolvedValueOnce({ id: offerId, orderId, riderId: riderActor.id })
            .mockResolvedValueOnce({
                id: offerId,
                orderId,
                status: DeliveryOfferStatus.PENDING,
                expiresAt: new Date(Date.now() + 30_000)
            });
        expect(await expireDeliveryOffer(offerId)).toEqual({ expired: false });
        expect(mockOutboxCreate).not.toHaveBeenCalled();

        // Overdue PENDING -> EXPIRED + outbox
        mockOfferFindUnique
            .mockResolvedValueOnce({ id: offerId, orderId, riderId: riderActor.id })
            .mockResolvedValueOnce({
                id: offerId,
                orderId,
                status: DeliveryOfferStatus.PENDING,
                expiresAt: new Date(Date.now() - 5_000)
            });
        mockOfferUpdateMany.mockResolvedValue({ count: 1 });
        mockOutboxCreate.mockResolvedValue({});

        expect(await expireDeliveryOffer(offerId)).toEqual({ expired: true, orderId });
        expect(mockOutboxCreate).toHaveBeenCalledWith({
            data: {
                eventType: DISPATCH_EVENTS.REDISPATCH_ORDER,
                aggregateId: orderId,
                payload: { orderId, reason: "OFFER_EXPIRED" },
                status: OutboxStatus.PENDING
            }
        });
    });
});
