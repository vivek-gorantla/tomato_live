import { jest } from "@jest/globals";
import { DeliveryOfferStatus, OrderStatus } from "../../src/generated/prisma/enums.js";
import { AppError } from "../../src/shared/errors/app-error.js";
import { DISPATCH_ERROR_CODES } from "../../src/modules/dispatch/dispatch.constants.js";
import { RIDER_ERROR_CODES } from "../../src/modules/riders/rider.constants.js";

const mockOrderFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOfferFindFirst = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOfferFindMany = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockFindNearByRiders = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockFilterActiveRiders = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockFilterAvailableRiders = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockFilterRidersByCapacity = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockCreateDeliveryOffer = jest.fn<(...args: unknown[]) => Promise<unknown>>();

jest.unstable_mockModule("../../src/config/database.js", () => ({
    prisma: {
        order: {
            findUnique: mockOrderFindUnique
        },
        deliveryOffer: {
            findFirst: mockOfferFindFirst,
            findMany: mockOfferFindMany
        }
    }
}));

jest.unstable_mockModule("../../src/modules/dispatch/dispatch.service.js", () => ({
    findNearByRiders: mockFindNearByRiders,
    filterActiveRiders: mockFilterActiveRiders,
    filterAvailableRiders: mockFilterAvailableRiders,
    filterRidersByCapacity: mockFilterRidersByCapacity
}));

jest.unstable_mockModule("../../src/modules/dispatch/delivery-offer.service.js", () => ({
    createDeliveryOffer: mockCreateDeliveryOffer
}));

jest.unstable_mockModule("../../src/config/logger.js", () => ({
    logger: {
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
        debug: jest.fn()
    }
}));

const { dispatchOrder, findCandidateRidersForOrder } = await import(
    "../../src/modules/dispatch/dispatch.engine.js"
);

describe("dispatch engine (unit)", () => {
    const orderId = "order-101";
    const coords = { latitude: 12.9716, longitude: 77.5946 };

    const riderA = { riderId: "prof-a", userId: "user-a", distanceKm: 0.5, activeOrderCount: 0, availableCapacity: 2 };
    const riderB = { riderId: "prof-b", userId: "user-b", distanceKm: 1.0, activeOrderCount: 0, availableCapacity: 2 };
    const riderC = { riderId: "prof-c", userId: "user-c", distanceKm: 1.8, activeOrderCount: 1, availableCapacity: 1 };

    function stubDiscoveryPipeline(eligible = [riderA, riderB, riderC]): void {
        mockFindNearByRiders.mockResolvedValue(eligible.map(({ riderId, distanceKm }) => ({ riderId, distanceKm })));
        mockFilterActiveRiders.mockResolvedValue(eligible.map(({ riderId, distanceKm }) => ({ riderId, distanceKm })));
        mockFilterAvailableRiders.mockResolvedValue(eligible.map(({ riderId, distanceKm }) => ({ riderId, distanceKm })));
        mockFilterRidersByCapacity.mockResolvedValue(eligible);
    }

    function stubReadyOrder(): void {
        mockOrderFindUnique.mockResolvedValue({
            id: orderId,
            status: OrderStatus.READY_FOR_PICKUP,
            riderId: null,
            restaurant: coords
        });
        mockOfferFindFirst.mockResolvedValue(null);
    }

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("findCandidateRidersForOrder excludes riders with prior offers and keeps distance order", async () => {
        stubDiscoveryPipeline();
        mockOfferFindMany.mockResolvedValue([
            { riderId: "user-a" },
            { riderId: "user-b" }
        ]);

        const candidates = await findCandidateRidersForOrder(orderId, coords);
        expect(candidates).toEqual([riderC]);
    });

    it("returns skip reasons for missing, non-ready, assigned, missing coords, and pending offer", async () => {
        mockOrderFindUnique.mockResolvedValueOnce(null);
        expect(await dispatchOrder(orderId)).toEqual({
            dispatched: false,
            reason: "ORDER_NOT_FOUND"
        });

        mockOrderFindUnique.mockResolvedValueOnce({
            id: orderId,
            status: OrderStatus.PREPARING,
            riderId: null,
            restaurant: coords
        });
        expect(await dispatchOrder(orderId)).toEqual({
            dispatched: false,
            reason: "ORDER_NOT_READY"
        });

        mockOrderFindUnique.mockResolvedValueOnce({
            id: orderId,
            status: OrderStatus.READY_FOR_PICKUP,
            riderId: "user-x",
            restaurant: coords
        });
        expect(await dispatchOrder(orderId)).toEqual({
            dispatched: false,
            reason: "ORDER_ALREADY_ASSIGNED"
        });

        mockOrderFindUnique.mockResolvedValueOnce({
            id: orderId,
            status: OrderStatus.READY_FOR_PICKUP,
            riderId: null,
            restaurant: { latitude: null, longitude: null }
        });
        expect(await dispatchOrder(orderId)).toEqual({
            dispatched: false,
            reason: "MISSING_RESTAURANT_COORDINATES"
        });

        mockOrderFindUnique.mockResolvedValueOnce({
            id: orderId,
            status: OrderStatus.READY_FOR_PICKUP,
            riderId: null,
            restaurant: coords
        });
        mockOfferFindFirst.mockResolvedValueOnce({ id: "pending-offer-1" });
        expect(await dispatchOrder(orderId)).toEqual({
            dispatched: false,
            reason: "PENDING_OFFER_EXISTS"
        });
    });

    it("dispatches to the nearest eligible candidate", async () => {
        stubReadyOrder();
        stubDiscoveryPipeline();
        mockOfferFindMany.mockResolvedValue([{ riderId: "user-a" }]);

        const createdOffer = {
            id: "offer-b",
            orderId,
            riderId: "user-b",
            status: DeliveryOfferStatus.PENDING,
            expiresAt: new Date(Date.now() + 30_000)
        };
        mockCreateDeliveryOffer.mockResolvedValue(createdOffer);

        const result = await dispatchOrder(orderId);
        expect(result).toEqual({ dispatched: true, offer: createdOffer });
        expect(mockCreateDeliveryOffer).toHaveBeenCalledWith({
            orderId,
            riderId: "user-b"
        });
    });

    it("falls back to next candidate on rider eligibility/capacity race", async () => {
        stubReadyOrder();
        stubDiscoveryPipeline();
        mockOfferFindMany.mockResolvedValue([]);

        const createdOffer = {
            id: "offer-c",
            orderId,
            riderId: "user-c",
            status: DeliveryOfferStatus.PENDING,
            expiresAt: new Date(Date.now() + 30_000)
        };
        mockCreateDeliveryOffer
            .mockRejectedValueOnce(
                new AppError(409, "Capacity full", DISPATCH_ERROR_CODES.RIDER_CAPACITY_EXCEEDED)
            )
            .mockRejectedValueOnce(
                new AppError(409, "Not online", RIDER_ERROR_CODES.RIDER_NOT_ONLINE)
            )
            .mockResolvedValueOnce(createdOffer);

        const result = await dispatchOrder(orderId);
        expect(result).toEqual({ dispatched: true, offer: createdOffer });
        expect(mockCreateDeliveryOffer).toHaveBeenCalledTimes(3);
    });

    it("stops cleanly on order-level race errors", async () => {
        stubReadyOrder();
        stubDiscoveryPipeline([riderA, riderB]);
        mockOfferFindMany.mockResolvedValue([]);

        mockCreateDeliveryOffer.mockRejectedValueOnce(
            new AppError(409, "Duplicate", DISPATCH_ERROR_CODES.DUPLICATE_ACTIVE_OFFER)
        );
        expect(await dispatchOrder(orderId)).toEqual({
            dispatched: false,
            reason: "PENDING_OFFER_EXISTS"
        });
        expect(mockCreateDeliveryOffer).toHaveBeenCalledTimes(1);

        jest.clearAllMocks();
        stubReadyOrder();
        stubDiscoveryPipeline([riderA, riderB]);
        mockOfferFindMany.mockResolvedValue([]);
        mockCreateDeliveryOffer.mockRejectedValueOnce(
            new AppError(409, "Assigned", DISPATCH_ERROR_CODES.ORDER_ALREADY_ASSIGNED)
        );
        expect(await dispatchOrder(orderId)).toEqual({
            dispatched: false,
            reason: "ORDER_ALREADY_ASSIGNED"
        });
    });

    it("returns NO_ELIGIBLE_RIDERS when all candidates are excluded or fail eligibility", async () => {
        stubReadyOrder();
        stubDiscoveryPipeline([riderA]);
        mockOfferFindMany.mockResolvedValue([]);
        mockCreateDeliveryOffer.mockRejectedValueOnce(
            new AppError(404, "Missing profile", RIDER_ERROR_CODES.RIDER_PROFILE_NOT_FOUND)
        );

        expect(await dispatchOrder(orderId)).toEqual({
            dispatched: false,
            reason: "NO_ELIGIBLE_RIDERS"
        });
    });

    it("rethrows unexpected errors so the worker retries", async () => {
        stubReadyOrder();
        stubDiscoveryPipeline([riderA]);
        mockOfferFindMany.mockResolvedValue([]);
        mockCreateDeliveryOffer.mockRejectedValueOnce(new Error("DB connection lost"));

        await expect(dispatchOrder(orderId)).rejects.toThrow("DB connection lost");
    });
});
