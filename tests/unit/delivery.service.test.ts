import { jest } from "@jest/globals";
import {
    DeliveryStatus,
    OrderStatus,
    OutboxStatus,
    RiderStatus
} from "../../src/generated/prisma/enums.js";
import type { Prisma } from "../../src/generated/prisma/client.js";
import {
    ensureDeliveryAssignedInTx,
    releaseRiderIfIdleInTx,
    syncDeliveryOnOrderStatusInTx
} from "../../src/modules/tracking/delivery.service.js";

function createTxMock() {
    return {
        riderProfile: {
            findUnique: jest.fn(),
            update: jest.fn(),
            updateMany: jest.fn()
        },
        order: {
            count: jest.fn(),
            findUnique: jest.fn()
        },
        delivery: {
            findUnique: jest.fn(),
            create: jest.fn(),
            update: jest.fn()
        },
        outboxEvent: {
            create: jest.fn()
        }
    };
}

describe("Delivery lifecycle tx helpers", () => {
    it("keeps rider ON_DELIVERY when another active order remains", async () => {
        const tx = createTxMock();
        tx.riderProfile.findUnique.mockResolvedValue({
            id: "profile-1",
            status: RiderStatus.ON_DELIVERY
        });
        tx.order.count.mockResolvedValue(1);

        const res = await releaseRiderIfIdleInTx(
            tx as unknown as Prisma.TransactionClient,
            "user-rider-1",
            "order-1"
        );

        expect(res).toEqual({ riderProfileId: "profile-1", releasedToAvailable: false });
        expect(tx.riderProfile.update).not.toHaveBeenCalled();
    });

    it("releases rider back to AVAILABLE when remaining active deliveries reach 0", async () => {
        const tx = createTxMock();
        tx.riderProfile.findUnique.mockResolvedValue({
            id: "profile-1",
            status: RiderStatus.ON_DELIVERY
        });
        tx.order.count.mockResolvedValue(0);
        tx.riderProfile.update.mockResolvedValue({});

        const res = await releaseRiderIfIdleInTx(
            tx as unknown as Prisma.TransactionClient,
            "user-rider-1",
            "order-2"
        );

        expect(res).toEqual({ riderProfileId: "profile-1", releasedToAvailable: true });
        expect(tx.riderProfile.update).toHaveBeenCalledWith({
            where: { id: "profile-1" },
            data: { status: RiderStatus.AVAILABLE }
        });
    });

    it("creates Delivery, flips AVAILABLE -> ON_DELIVERY, and emits DELIVERY_ASSIGNED outbox event", async () => {
        const tx = createTxMock();
        tx.order.findUnique.mockResolvedValue({
            deliveryLatitude: 12.9716,
            deliveryLongitude: 77.6412,
            restaurant: { latitude: 12.975, longitude: 77.606 }
        });
        tx.delivery.findUnique.mockResolvedValue(null);
        tx.delivery.create.mockResolvedValue({
            id: "del-1",
            orderId: "order-1",
            riderId: "user-rider-1",
            riderProfileId: "profile-1",
            status: DeliveryStatus.ASSIGNED
        });
        tx.riderProfile.updateMany.mockResolvedValue({ count: 1 });
        tx.outboxEvent.create.mockResolvedValue({});

        const { delivery } = await ensureDeliveryAssignedInTx(
            tx as unknown as Prisma.TransactionClient,
            {
                orderId: "order-1",
                riderUserId: "user-rider-1",
                riderProfileId: "profile-1"
            }
        );

        expect(delivery.status).toBe(DeliveryStatus.ASSIGNED);
        expect(tx.riderProfile.updateMany).toHaveBeenCalledWith({
            where: { id: "profile-1", status: RiderStatus.AVAILABLE },
            data: { status: RiderStatus.ON_DELIVERY }
        });
        expect(tx.outboxEvent.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    eventType: "DELIVERY_ASSIGNED",
                    aggregateId: "order-1",
                    status: OutboxStatus.PENDING
                })
            })
        );
    });

    it("syncs OUT_FOR_DELIVERY -> PICKED_UP and DELIVERED -> DELIVERED with rider release", async () => {
        const tx = createTxMock();
        tx.delivery.findUnique.mockResolvedValue({
            id: "del-1",
            riderId: "user-rider-1",
            riderProfileId: "profile-1",
            status: DeliveryStatus.ASSIGNED,
            pickedUpAt: null
        });
        tx.delivery.update.mockResolvedValueOnce({
            id: "del-1",
            orderId: "order-1",
            riderId: "user-rider-1",
            riderProfileId: "profile-1",
            status: DeliveryStatus.PICKED_UP,
            pickedUpAt: new Date()
        });
        tx.outboxEvent.create.mockResolvedValue({});

        const pickupSync = await syncDeliveryOnOrderStatusInTx(
            tx as unknown as Prisma.TransactionClient,
            {
                orderId: "order-1",
                riderUserId: "user-rider-1",
                newOrderStatus: OrderStatus.OUT_FOR_DELIVERY
            }
        );
        expect(pickupSync.delivery?.status).toBe(DeliveryStatus.PICKED_UP);
        expect(pickupSync.isTerminal).toBe(false);

        tx.delivery.findUnique.mockResolvedValue({
            id: "del-1",
            riderId: "user-rider-1",
            riderProfileId: "profile-1",
            status: DeliveryStatus.PICKED_UP,
            pickedUpAt: new Date()
        });
        tx.delivery.update.mockResolvedValueOnce({
            id: "del-1",
            orderId: "order-1",
            riderId: "user-rider-1",
            riderProfileId: "profile-1",
            status: DeliveryStatus.DELIVERED
        });
        tx.riderProfile.findUnique.mockResolvedValue({
            id: "profile-1",
            status: RiderStatus.ON_DELIVERY
        });
        tx.order.count.mockResolvedValue(0);
        tx.riderProfile.update.mockResolvedValue({});

        const deliverSync = await syncDeliveryOnOrderStatusInTx(
            tx as unknown as Prisma.TransactionClient,
            {
                orderId: "order-1",
                riderUserId: "user-rider-1",
                newOrderStatus: OrderStatus.DELIVERED
            }
        );
        expect(deliverSync.delivery?.status).toBe(DeliveryStatus.DELIVERED);
        expect(deliverSync.isTerminal).toBe(true);
        expect(tx.riderProfile.update).toHaveBeenCalledWith({
            where: { id: "profile-1" },
            data: { status: RiderStatus.AVAILABLE }
        });
    });
});
