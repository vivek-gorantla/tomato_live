import { jest } from "@jest/globals";
import {
    DeliveryOfferStatus,
    OrderStatus,
    OutboxStatus,
    Role
} from "../../src/generated/prisma/enums.js";
import { DISPATCH_EVENTS } from "../../src/modules/dispatch/dispatch.constants.js";

const mockOrderFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOrderUpdateMany = jest.fn<(...args: unknown[]) => Promise<{ count: number }>>();
const mockOrderFindUniqueOrThrow = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockHistoryCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOutboxCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockDeliveryOfferUpdateMany = jest.fn<(...args: unknown[]) => Promise<{ count: number }>>();
const mockQueryRaw = jest.fn<(...args: unknown[]) => Promise<unknown>>();

const mockTx = {
    order: {
        findUnique: mockOrderFindUnique,
        updateMany: mockOrderUpdateMany,
        findUniqueOrThrow: mockOrderFindUniqueOrThrow
    },
    orderStatusHistory: {
        create: mockHistoryCreate
    },
    outboxEvent: {
        create: mockOutboxCreate
    },
    deliveryOffer: {
        updateMany: mockDeliveryOfferUpdateMany
    },
    $queryRaw: mockQueryRaw
};

jest.unstable_mockModule("../../src/config/database.js", () => ({
    prisma: {
        $transaction: async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)
    }
}));

jest.unstable_mockModule("../../src/modules/restaurants/restaurant.service.js", () => ({
    invalidateRestaurantMenuCache: jest.fn()
}));

jest.unstable_mockModule("../../src/modules/tracking/delivery.service.js", () => ({
    ensureDeliveryAssignedInTx: jest.fn(),
    publishDeliveryLifecycleUpdateSafely: jest.fn().mockResolvedValue(undefined),
    syncDeliveryOnOrderStatusInTx: jest.fn().mockResolvedValue({
        delivery: null,
        riderProfileId: null,
        isTerminal: false
    })
}));

jest.unstable_mockModule("../../src/config/logger.js", () => ({
    logger: {
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
        debug: jest.fn()
    }
}));

const { transitionOrderStatus } = await import(
    "../../src/modules/orders/order.service.js"
);

describe("order lifecycle transactional outbox hooks (unit)", () => {
    const orderId = "order-1";
    const ownerId = "owner-1";
    const customerId = "cust-1";
    const restaurantId = "rest-1";

    function stubOrder(status: OrderStatus): void {
        mockOrderFindUnique.mockResolvedValue({
            id: orderId,
            status,
            customerId,
            restaurantId,
            riderId: null,
            restaurant: { ownerId },
            items: []
        });
        mockOrderUpdateMany.mockResolvedValue({ count: 1 });
        mockHistoryCreate.mockResolvedValue({});
        mockOutboxCreate.mockResolvedValue({});
        mockDeliveryOfferUpdateMany.mockResolvedValue({ count: 0 });
        mockOrderFindUniqueOrThrow.mockResolvedValue({ id: orderId, status });
    }

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("emits ORDER_READY_FOR_PICKUP outbox event inside transaction when transitioning to READY_FOR_PICKUP", async () => {
        stubOrder(OrderStatus.PREPARING);

        await transitionOrderStatus({
            orderId,
            targetStatus: OrderStatus.READY_FOR_PICKUP,
            actor: { id: ownerId, role: Role.RESTAURANT }
        });

        expect(mockOutboxCreate).toHaveBeenCalledWith({
            data: {
                eventType: DISPATCH_EVENTS.ORDER_READY_FOR_PICKUP,
                aggregateId: orderId,
                payload: { orderId },
                status: OutboxStatus.PENDING
            }
        });
        expect(mockDeliveryOfferUpdateMany).not.toHaveBeenCalled();
    });

    it("does not emit ORDER_READY_FOR_PICKUP outbox event for PREPARING transition", async () => {
        stubOrder(OrderStatus.CONFIRMED);

        await transitionOrderStatus({
            orderId,
            targetStatus: OrderStatus.PREPARING,
            actor: { id: ownerId, role: Role.RESTAURANT }
        });

        expect(mockOutboxCreate).not.toHaveBeenCalled();
        expect(mockDeliveryOfferUpdateMany).not.toHaveBeenCalled();
    });

    it("cancels lingering PENDING delivery offers when order is CANCELLED or REJECTED", async () => {
        stubOrder(OrderStatus.CONFIRMED);

        await transitionOrderStatus({
            orderId,
            targetStatus: OrderStatus.CANCELLED,
            actor: { id: customerId, role: Role.CUSTOMER },
            reason: "Changed mind"
        });

        expect(mockDeliveryOfferUpdateMany).toHaveBeenCalledWith({
            where: {
                orderId,
                status: DeliveryOfferStatus.PENDING
            },
            data: {
                status: DeliveryOfferStatus.CANCELLED
            }
        });
        expect(mockOutboxCreate).not.toHaveBeenCalled();

        jest.clearAllMocks();
        stubOrder(OrderStatus.PLACED);

        await transitionOrderStatus({
            orderId,
            targetStatus: OrderStatus.REJECTED,
            actor: { id: ownerId, role: Role.RESTAURANT },
            reason: "Out of ingredients"
        });

        expect(mockDeliveryOfferUpdateMany).toHaveBeenCalledWith({
            where: {
                orderId,
                status: DeliveryOfferStatus.PENDING
            },
            data: {
                status: DeliveryOfferStatus.CANCELLED
            }
        });
    });
});
