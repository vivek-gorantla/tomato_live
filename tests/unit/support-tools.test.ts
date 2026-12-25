import { jest } from "@jest/globals";
import {
    DeliveryOfferStatus,
    DeliveryStatus,
    OrderStatus
} from "../../src/generated/prisma/enums.js";

const mockOrderFindFirst = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockBuildTrackingSnapshot = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockComputeDeliveryEta = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockLoggerWarn = jest.fn();
const mockLoggerError = jest.fn();

jest.unstable_mockModule("../../src/config/database.js", () => ({
    prisma: {
        order: {
            findFirst: mockOrderFindFirst
        }
    }
}));

jest.unstable_mockModule("../../src/modules/tracking/tracking.service.js", () => ({
    buildTrackingSnapshot: mockBuildTrackingSnapshot
}));

jest.unstable_mockModule("../../src/modules/tracking/eta.service.js", () => ({
    computeDeliveryEta: mockComputeDeliveryEta
}));

jest.unstable_mockModule("../../src/config/logger.js", () => ({
    logger: {
        info: jest.fn(),
        warn: mockLoggerWarn,
        error: mockLoggerError,
        debug: jest.fn()
    }
}));

const {
    executeSupportTool,
    SUPPORT_TOOL_DEFINITIONS
} = await import("../../src/modules/support/tools/support.tools.js");
const { getOrderTimelineTool } = await import(
    "../../src/modules/support/tools/order.tools.js"
);

describe("support tools (unit)", () => {
    const context = {
        customerId: "11111111-1111-4111-8111-111111111111",
        orderId: "22222222-2222-4222-8222-222222222222"
    };

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("never exposes orderId parameter in tool JSON schemas", () => {
        for (const def of SUPPORT_TOOL_DEFINITIONS) {
            expect(def.parameters).toEqual({
                type: "object",
                properties: {},
                additionalProperties: false
            });
        }
    });

    it("rejects unknown or disallowed tool names safely", async () => {
        const output = await executeSupportTool("execute_sql", context);
        expect(output.data).toEqual({
            available: false,
            error: "UNKNOWN_TOOL"
        });
        expect(mockLoggerWarn).toHaveBeenCalled();
    });

    it("ignores spoofed orderId arguments from prompt-injected LLM and enforces server context", async () => {
        mockOrderFindFirst.mockResolvedValue({
            id: context.orderId,
            status: OrderStatus.PREPARING,
            totalAmountPaise: 45000,
            rejectionReason: null,
            cancellationReason: null,
            createdAt: new Date("2026-12-25T10:00:00.000Z"),
            updatedAt: new Date("2026-12-25T10:05:00.000Z"),
            restaurant: { name: "Spice Route" },
            items: [{ itemName: "Paneer Tikka", quantity: 2 }]
        });

        const output = await executeSupportTool(
            "get_order_details",
            context,
            JSON.stringify({ orderId: "99999999-9999-4999-8999-999999999999" })
        );

        expect(mockOrderFindFirst).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    id: context.orderId,
                    customerId: context.customerId
                }
            })
        );
        expect(mockLoggerWarn).toHaveBeenCalled();
        expect(output.sources).toEqual(["order_status"]);
        expect(output.data).toMatchObject({
            available: true,
            orderId: context.orderId,
            status: OrderStatus.PREPARING,
            itemCount: 2
        });
    });

    it("returns explicit unavailable when order does not belong to customer", async () => {
        mockOrderFindFirst.mockResolvedValue(null);

        const output = await executeSupportTool("get_order_details", context);
        expect(output.sources).toEqual([]);
        expect(output.unavailableData).toEqual(["order_details"]);
        expect(output.data).toEqual({
            available: false,
            reason: "ORDER_NOT_FOUND"
        });
    });

    it("computes preparation overdue minutes accurately in get_order_timeline", async () => {
        const now = new Date("2026-12-25T10:30:00.000Z");
        mockOrderFindFirst.mockResolvedValue({
            id: context.orderId,
            status: OrderStatus.PREPARING,
            createdAt: new Date("2026-12-25T10:00:00.000Z"),
            updatedAt: new Date("2026-12-25T10:02:00.000Z"),
            statusHistory: [
                {
                    previousStatus: null,
                    newStatus: OrderStatus.PLACED,
                    createdAt: new Date("2026-12-25T10:00:00.000Z")
                },
                {
                    previousStatus: OrderStatus.PLACED,
                    newStatus: OrderStatus.CONFIRMED,
                    createdAt: new Date("2026-12-25T10:02:00.000Z")
                },
                {
                    previousStatus: OrderStatus.CONFIRMED,
                    newStatus: OrderStatus.PREPARING,
                    createdAt: new Date("2026-12-25T10:05:00.000Z")
                }
            ],
            delivery: null
        });

        const output = await getOrderTimelineTool(context, now);
        expect(output.sources).toEqual(["order_timeline"]);
        expect(output.data).toMatchObject({
            available: true,
            orderStatus: OrderStatus.PREPARING,
            expectedPreparationMinutes: 15,
            preparationElapsedMinutes: 25,
            preparationOverdueMinutes: 10
        });
    });

    it("omits live coordinates and marks riderLocationStatus STALE when Redis GPS is stale", async () => {
        mockOrderFindFirst.mockResolvedValue({
            id: context.orderId,
            status: OrderStatus.OUT_FOR_DELIVERY,
            riderId: "33333333-3333-4333-8333-333333333333",
            deliveryOffers: [{ status: DeliveryOfferStatus.ACCEPTED }]
        });
        mockBuildTrackingSnapshot.mockResolvedValue({
            orderId: context.orderId,
            orderStatus: OrderStatus.OUT_FOR_DELIVERY,
            delivery: {
                id: "44444444-4444-4444-8444-444444444444",
                status: DeliveryStatus.PICKED_UP,
                assignedAt: "2026-12-25T10:15:00.000Z",
                arrivedAtRestaurantAt: "2026-12-25T10:18:00.000Z",
                pickedUpAt: "2026-12-25T10:20:00.000Z",
                deliveredAt: null,
                cancelledAt: null
            },
            restaurant: { id: "r1", name: "Spice Route", address: "A", latitude: 12.97, longitude: 77.59 },
            destination: { address: "B", latitude: 12.98, longitude: 77.61 },
            rider: {
                id: "rp1",
                name: "Rahul Verma",
                vehicleModel: "Honda Activa",
                vehicleRegistration: "KA01AB1234",
                location: {
                    latitude: 12.975,
                    longitude: 77.601,
                    heading: 90,
                    speedMps: 6,
                    updatedAt: "2026-12-25T10:21:00.000Z",
                    isStale: true
                }
            },
            eta: null,
            lastEventId: "1",
            updatedAt: "2026-12-25T10:25:00.000Z"
        });

        const output = await executeSupportTool("get_delivery_status", context);
        expect(output.sources).toEqual(["delivery_status"]);
        expect(output.unavailableData).toContain("rider_location_stale");
        expect(output.data).toMatchObject({
            riderLocationStatus: "STALE",
            currentLocation: null,
            rider: {
                firstName: "Rahul",
                vehicleModel: "Honda Activa"
            }
        });
    });

    it("refuses to report an ETA when rider GPS is stale during PICKED_UP phase", async () => {
        mockOrderFindFirst.mockResolvedValue({
            id: context.orderId,
            status: OrderStatus.OUT_FOR_DELIVERY
        });
        mockBuildTrackingSnapshot.mockResolvedValue({
            orderId: context.orderId,
            orderStatus: OrderStatus.OUT_FOR_DELIVERY,
            delivery: {
                id: "44444444-4444-4444-8444-444444444444",
                status: DeliveryStatus.PICKED_UP,
                assignedAt: "2026-12-25T10:15:00.000Z",
                arrivedAtRestaurantAt: null,
                pickedUpAt: "2026-12-25T10:20:00.000Z",
                deliveredAt: null,
                cancelledAt: null
            },
            restaurant: { id: "r1", name: "Spice Route", address: "A", latitude: 12.97, longitude: 77.59 },
            destination: { address: "B", latitude: 12.98, longitude: 77.61 },
            rider: {
                id: "rp1",
                name: "Rahul Verma",
                vehicleModel: "Honda Activa",
                vehicleRegistration: null,
                location: {
                    latitude: 12.975,
                    longitude: 77.601,
                    heading: null,
                    speedMps: null,
                    updatedAt: "2026-12-25T10:21:00.000Z",
                    isStale: true
                }
            },
            eta: {
                phase: "TO_CUSTOMER",
                minutes: 8,
                distanceKm: 1.5,
                estimatedArrivalAt: "2026-12-25T10:33:00.000Z",
                source: "HAVERSINE_ESTIMATE",
                computedAt: "2026-12-25T10:25:00.000Z"
            },
            lastEventId: "1",
            updatedAt: "2026-12-25T10:25:00.000Z"
        });

        const output = await executeSupportTool("get_delivery_eta", context);
        expect(mockComputeDeliveryEta).not.toHaveBeenCalled();
        expect(output.unavailableData).toContain("delivery_eta_stale_location");
        expect(output.data).toMatchObject({
            available: false,
            reason: "STALE_RIDER_LOCATION"
        });
    });

    it("returns reliable ETA when rider GPS is fresh", async () => {
        mockOrderFindFirst.mockResolvedValue({
            id: context.orderId,
            status: OrderStatus.OUT_FOR_DELIVERY
        });
        mockBuildTrackingSnapshot.mockResolvedValue({
            orderId: context.orderId,
            orderStatus: OrderStatus.OUT_FOR_DELIVERY,
            delivery: {
                id: "44444444-4444-4444-8444-444444444444",
                status: DeliveryStatus.PICKED_UP,
                assignedAt: "2026-12-25T10:15:00.000Z",
                arrivedAtRestaurantAt: null,
                pickedUpAt: "2026-12-25T10:20:00.000Z",
                deliveredAt: null,
                cancelledAt: null
            },
            restaurant: { id: "r1", name: "Spice Route", address: "A", latitude: 12.97, longitude: 77.59 },
            destination: { address: "B", latitude: 12.98, longitude: 77.61 },
            rider: {
                id: "rp1",
                name: "Rahul Verma",
                vehicleModel: "Honda Activa",
                vehicleRegistration: null,
                location: {
                    latitude: 12.975,
                    longitude: 77.601,
                    heading: 90,
                    speedMps: 6,
                    updatedAt: "2026-12-25T10:24:50.000Z",
                    isStale: false
                }
            },
            eta: null,
            lastEventId: "1",
            updatedAt: "2026-12-25T10:25:00.000Z"
        });
        mockComputeDeliveryEta.mockResolvedValue({
            phase: "TO_CUSTOMER",
            minutes: 9,
            distanceKm: 1.8,
            estimatedArrivalAt: "2026-12-25T10:34:00.000Z",
            source: "HAVERSINE_ESTIMATE",
            computedAt: "2026-12-25T10:25:00.000Z"
        });

        const output = await executeSupportTool("get_delivery_eta", context);
        expect(output.sources).toEqual(["delivery_eta"]);
        expect(output.data).toMatchObject({
            available: true,
            phase: "TO_CUSTOMER",
            etaMinutes: 9,
            distanceRemainingKm: 1.8
        });
    });

    it("never exposes rider coordinates on terminal orders", async () => {
        mockOrderFindFirst.mockResolvedValue({
            id: context.orderId,
            status: OrderStatus.DELIVERED,
            riderId: "33333333-3333-4333-8333-333333333333",
            deliveryOffers: [{ status: DeliveryOfferStatus.ACCEPTED }]
        });
        mockBuildTrackingSnapshot.mockResolvedValue({
            orderId: context.orderId,
            orderStatus: OrderStatus.DELIVERED,
            delivery: {
                id: "44444444-4444-4444-8444-444444444444",
                status: DeliveryStatus.DELIVERED,
                assignedAt: "2026-12-25T10:15:00.000Z",
                arrivedAtRestaurantAt: null,
                pickedUpAt: "2026-12-25T10:20:00.000Z",
                deliveredAt: "2026-12-25T10:32:00.000Z",
                cancelledAt: null
            },
            restaurant: { id: "r1", name: "Spice Route", address: "A", latitude: 12.97, longitude: 77.59 },
            destination: { address: "B", latitude: 12.98, longitude: 77.61 },
            rider: {
                id: "rp1",
                name: "Rahul Verma",
                vehicleModel: "Honda Activa",
                vehicleRegistration: null,
                location: {
                    latitude: 12.98,
                    longitude: 77.61,
                    heading: null,
                    speedMps: null,
                    updatedAt: "2026-12-25T10:32:00.000Z",
                    isStale: false
                }
            },
            eta: null,
            lastEventId: "2",
            updatedAt: "2026-12-25T10:32:00.000Z"
        });

        const output = await executeSupportTool("get_delivery_status", context);
        expect(output.data).toMatchObject({
            riderLocationStatus: "NOT_APPLICABLE_TERMINAL",
            currentLocation: null,
            lastLocationUpdatedAt: null
        });
    });
});
