import {
    DelayReason,
    DeliveryOfferStatus,
    DeliveryStatus,
    OrderStatus,
    OutboxStatus
} from "../../src/generated/prisma/enums.js";
import { calculateDelayMetrics } from "../../src/modules/support/delay-intelligence/delay-rules.js";
import type { DelayAnalysisOrderInput } from "../../src/modules/support/delay-intelligence/delay.types.js";

function makeBaseOrder(
    overrides: Partial<DelayAnalysisOrderInput> = {}
): DelayAnalysisOrderInput {
    return {
        id: "22222222-2222-4222-8222-222222222222",
        status: OrderStatus.DELIVERED,
        createdAt: new Date("2026-12-25T10:00:00.000Z"),
        deliveryLatitude: 12.9716,
        deliveryLongitude: 77.6412,
        restaurant: {
            id: "33333333-3333-4333-8333-333333333333",
            latitude: 12.975,
            longitude: 77.606
        },
        statusHistory: [
            { previousStatus: null, newStatus: OrderStatus.PLACED, createdAt: new Date("2026-12-25T10:00:00.000Z") },
            { previousStatus: OrderStatus.PLACED, newStatus: OrderStatus.CONFIRMED, createdAt: new Date("2026-12-25T10:02:00.000Z") },
            { previousStatus: OrderStatus.CONFIRMED, newStatus: OrderStatus.READY_FOR_PICKUP, createdAt: new Date("2026-12-25T10:15:00.000Z") },
            { previousStatus: OrderStatus.READY_FOR_PICKUP, newStatus: OrderStatus.OUT_FOR_DELIVERY, createdAt: new Date("2026-12-25T10:22:00.000Z") },
            { previousStatus: OrderStatus.OUT_FOR_DELIVERY, newStatus: OrderStatus.DELIVERED, createdAt: new Date("2026-12-25T10:37:00.000Z") }
        ],
        delivery: {
            status: DeliveryStatus.DELIVERED,
            assignedAt: new Date("2026-12-25T10:17:00.000Z"),
            arrivedAtRestaurantAt: new Date("2026-12-25T10:20:00.000Z"),
            pickedUpAt: new Date("2026-12-25T10:22:00.000Z"),
            deliveredAt: new Date("2026-12-25T10:37:00.000Z"),
            cancelledAt: null
        },
        deliveryOffers: [
            {
                status: DeliveryOfferStatus.ACCEPTED,
                createdAt: new Date("2026-12-25T10:15:30.000Z"),
                respondedAt: new Date("2026-12-25T10:17:00.000Z"),
                expiresAt: new Date("2026-12-25T10:16:00.000Z")
            }
        ],
        outboxEvents: [
            {
                eventType: "ORDER_READY_FOR_PICKUP",
                status: OutboxStatus.PUBLISHED,
                attempts: 1,
                createdAt: new Date("2026-12-25T10:15:00.000Z"),
                publishedAt: new Date("2026-12-25T10:15:03.000Z"),
                lastError: null
            }
        ],
        ...overrides
    };
}

describe("delay rules calculator (unit)", () => {
    it("classifies an on-time order as NONE with 0 delay minutes", () => {
        const metrics = calculateDelayMetrics(makeBaseOrder());
        expect(metrics.hasSufficientData).toBe(true);
        expect(metrics.deterministicPrimaryReason).toBe(DelayReason.NONE);
        expect(metrics.totalDelayMinutes).toBe(0);
        expect(metrics.candidateReasons).toEqual([]);
    });

    it("detects RESTAURANT_PREPARATION delay accurately", () => {
        const order = makeBaseOrder({
            statusHistory: [
                { previousStatus: null, newStatus: OrderStatus.PLACED, createdAt: new Date("2026-12-25T10:00:00.000Z") },
                { previousStatus: OrderStatus.PLACED, newStatus: OrderStatus.CONFIRMED, createdAt: new Date("2026-12-25T10:02:00.000Z") },
                { previousStatus: OrderStatus.CONFIRMED, newStatus: OrderStatus.READY_FOR_PICKUP, createdAt: new Date("2026-12-25T10:30:00.000Z") },
                { previousStatus: OrderStatus.READY_FOR_PICKUP, newStatus: OrderStatus.OUT_FOR_DELIVERY, createdAt: new Date("2026-12-25T10:35:00.000Z") },
                { previousStatus: OrderStatus.OUT_FOR_DELIVERY, newStatus: OrderStatus.DELIVERED, createdAt: new Date("2026-12-25T10:50:00.000Z") }
            ],
            delivery: {
                status: DeliveryStatus.DELIVERED,
                assignedAt: new Date("2026-12-25T10:31:00.000Z"),
                arrivedAtRestaurantAt: null,
                pickedUpAt: new Date("2026-12-25T10:35:00.000Z"),
                deliveredAt: new Date("2026-12-25T10:50:00.000Z"),
                cancelledAt: null
            }
        });

        const metrics = calculateDelayMetrics(order);
        expect(metrics.deterministicPrimaryReason).toBe(DelayReason.RESTAURANT_PREPARATION);
        expect(metrics.preparation.delayMinutes).toBe(13);
        expect(metrics.totalDelayMinutes).toBe(13);
        expect(metrics.deterministicEvidence[0]).toContain("13 minutes");
    });

    it("detects RIDER_ASSIGNMENT delay with expired offer context", () => {
        const order = makeBaseOrder({
            delivery: {
                status: DeliveryStatus.DELIVERED,
                assignedAt: new Date("2026-12-25T10:30:00.000Z"),
                arrivedAtRestaurantAt: null,
                pickedUpAt: new Date("2026-12-25T10:35:00.000Z"),
                deliveredAt: new Date("2026-12-25T10:50:00.000Z"),
                cancelledAt: null
            },
            deliveryOffers: [
                {
                    status: DeliveryOfferStatus.EXPIRED,
                    createdAt: new Date("2026-12-25T10:15:30.000Z"),
                    respondedAt: null,
                    expiresAt: new Date("2026-12-25T10:16:00.000Z")
                },
                {
                    status: DeliveryOfferStatus.REJECTED,
                    createdAt: new Date("2026-12-25T10:18:00.000Z"),
                    respondedAt: new Date("2026-12-25T10:18:10.000Z"),
                    expiresAt: new Date("2026-12-25T10:18:30.000Z")
                }
            ]
        });

        const metrics = calculateDelayMetrics(order);
        expect(metrics.deterministicPrimaryReason).toBe(DelayReason.RIDER_ASSIGNMENT);
        expect(metrics.riderAssignment.expiredOfferCount).toBe(1);
        expect(metrics.riderAssignment.rejectedOfferCount).toBe(1);
        expect(metrics.deterministicEvidence[0]).toContain("1 expired, 1 rejected");
    });

    it("detects SYSTEM_DISPATCH delay when outbox event lagged or failed", () => {
        const order = makeBaseOrder({
            delivery: {
                status: DeliveryStatus.DELIVERED,
                assignedAt: new Date("2026-12-25T10:28:00.000Z"),
                arrivedAtRestaurantAt: null,
                pickedUpAt: new Date("2026-12-25T10:32:00.000Z"),
                deliveredAt: new Date("2026-12-25T10:47:00.000Z"),
                cancelledAt: null
            },
            outboxEvents: [
                {
                    eventType: "ORDER_READY_FOR_PICKUP",
                    status: OutboxStatus.PUBLISHED,
                    attempts: 4,
                    createdAt: new Date("2026-12-25T10:15:00.000Z"),
                    publishedAt: new Date("2026-12-25T10:24:00.000Z"),
                    lastError: "Redis timeout"
                }
            ]
        });

        const metrics = calculateDelayMetrics(order);
        expect(metrics.deterministicPrimaryReason).toBe(DelayReason.SYSTEM_DISPATCH);
        expect(metrics.dispatchInfra.hasSystemSignal).toBe(true);
    });

    it("detects RIDER_PICKUP delay", () => {
        const order = makeBaseOrder({
            delivery: {
                status: DeliveryStatus.DELIVERED,
                assignedAt: new Date("2026-12-25T10:17:00.000Z"),
                arrivedAtRestaurantAt: new Date("2026-12-25T10:25:00.000Z"),
                pickedUpAt: new Date("2026-12-25T10:37:00.000Z"),
                deliveredAt: new Date("2026-12-25T10:52:00.000Z"),
                cancelledAt: null
            }
        });

        const metrics = calculateDelayMetrics(order);
        expect(metrics.deterministicPrimaryReason).toBe(DelayReason.RIDER_PICKUP);
        expect(metrics.riderPickup.delayMinutes).toBe(10);
    });

    it("detects DELIVERY_TRANSIT delay", () => {
        const order = makeBaseOrder({
            delivery: {
                status: DeliveryStatus.DELIVERED,
                assignedAt: new Date("2026-12-25T10:17:00.000Z"),
                arrivedAtRestaurantAt: new Date("2026-12-25T10:20:00.000Z"),
                pickedUpAt: new Date("2026-12-25T10:22:00.000Z"),
                deliveredAt: new Date("2026-12-25T11:10:00.000Z"),
                cancelledAt: null
            }
        });

        const metrics = calculateDelayMetrics(order);
        expect(metrics.deterministicPrimaryReason).toBe(DelayReason.DELIVERY_TRANSIT);
        expect(metrics.deliveryTransit.delayMinutes).toBeGreaterThan(20);
    });

    it("classifies orders with missing lifecycle timestamps as UNKNOWN", () => {
        const order = makeBaseOrder({
            status: OrderStatus.DELIVERED,
            statusHistory: [
                { previousStatus: null, newStatus: OrderStatus.PLACED, createdAt: new Date("2026-12-25T10:00:00.000Z") }
            ],
            delivery: null,
            outboxEvents: []
        });

        const metrics = calculateDelayMetrics(order);
        expect(metrics.hasSufficientData).toBe(false);
        expect(metrics.deterministicPrimaryReason).toBe(DelayReason.UNKNOWN);
    });
});
