import { jest } from "@jest/globals";
import { DeliveryStatus } from "../../src/generated/prisma/enums.js";
import {
    computeDeliveryEta,
    computeEffectiveSpeedKmh,
    getRoutingEtaProvider,
    haversineDistanceKm,
    haversineEtaProvider,
    setRoutingEtaProvider
} from "../../src/modules/tracking/eta.service.js";
import type { RoutingEtaProvider } from "../../src/modules/tracking/tracking.types.js";

describe("ETA service", () => {
    afterEach(() => {
        setRoutingEtaProvider(haversineEtaProvider);
    });

    it("computes accurate haversine distance for known coordinates", () => {
        // Bengaluru MG Road -> Indiranagar (~3.8 km straight line)
        const dist = haversineDistanceKm(
            { latitude: 12.975, longitude: 77.606 },
            { latitude: 12.9716, longitude: 77.6412 }
        );
        expect(dist).toBeGreaterThan(3.5);
        expect(dist).toBeLessThan(4.2);
    });

    it("returns 0 for identical coordinates", () => {
        const dist = haversineDistanceKm(
            { latitude: 12.9716, longitude: 77.5946 },
            { latitude: 12.9716, longitude: 77.5946 }
        );
        expect(dist).toBeCloseTo(0, 6);
    });

    it("blends valid sensor speed with city default and falls back when out of range", () => {
        expect(computeEffectiveSpeedKmh(null)).toBe(22);
        expect(computeEffectiveSpeedKmh(0.2)).toBe(22); // stopped / slow red light
        expect(computeEffectiveSpeedKmh(30)).toBe(22); // unrealistic spike > 18 m/s

        // 10 m/s = 36 km/h -> 0.35 * 36 + 0.65 * 22 = 26.9 km/h
        expect(computeEffectiveSpeedKmh(10)).toBeCloseTo(26.9, 1);
    });

    it("computes TO_RESTAURANT ETA during ASSIGNED phase", async () => {
        const now = new Date("2026-12-24T12:00:00.000Z");
        const eta = await computeDeliveryEta({
            deliveryStatus: DeliveryStatus.ASSIGNED,
            riderLocation: { latitude: 12.96, longitude: 77.59 },
            restaurantLocation: { latitude: 12.975, longitude: 77.606 },
            destinationLocation: { latitude: 12.9716, longitude: 77.6412 },
            now
        });

        expect(eta).not.toBeNull();
        expect(eta?.phase).toBe("TO_RESTAURANT");
        expect(eta?.minutes).toBeGreaterThanOrEqual(5);
        expect(eta?.distanceKm).toBeGreaterThan(0);
        expect(eta?.source).toBe("HAVERSINE_ESTIMATE");
    });

    it("adds restaurant wait buffer during ARRIVED_AT_RESTAURANT phase", async () => {
        const now = new Date("2026-12-24T12:00:00.000Z");
        const arrivedEta = await computeDeliveryEta({
            deliveryStatus: DeliveryStatus.ARRIVED_AT_RESTAURANT,
            riderLocation: null,
            restaurantLocation: { latitude: 12.975, longitude: 77.606 },
            destinationLocation: { latitude: 12.9716, longitude: 77.6412 },
            now
        });

        const pickedUpEta = await computeDeliveryEta({
            deliveryStatus: DeliveryStatus.PICKED_UP,
            riderLocation: { latitude: 12.975, longitude: 77.606 },
            restaurantLocation: { latitude: 12.975, longitude: 77.606 },
            destinationLocation: { latitude: 12.9716, longitude: 77.6412 },
            now
        });

        expect(arrivedEta?.phase).toBe("TO_CUSTOMER");
        expect(pickedUpEta?.phase).toBe("TO_CUSTOMER");
        expect(arrivedEta!.minutes).toBe(pickedUpEta!.minutes + 5);
    });

    it("returns COMPLETED 0-minute ETA when DELIVERED and null when CANCELLED or missing coords", async () => {
        const delivered = await computeDeliveryEta({
            deliveryStatus: DeliveryStatus.DELIVERED,
            riderLocation: null,
            restaurantLocation: null,
            destinationLocation: null
        });
        expect(delivered?.phase).toBe("COMPLETED");
        expect(delivered?.minutes).toBe(0);
        expect(delivered?.distanceKm).toBe(0);

        const cancelled = await computeDeliveryEta({
            deliveryStatus: DeliveryStatus.CANCELLED,
            riderLocation: { latitude: 12.97, longitude: 77.59 },
            restaurantLocation: { latitude: 12.975, longitude: 77.606 },
            destinationLocation: { latitude: 12.9716, longitude: 77.6412 }
        });
        expect(cancelled).toBeNull();

        const missingDest = await computeDeliveryEta({
            deliveryStatus: DeliveryStatus.PICKED_UP,
            riderLocation: { latitude: 12.97, longitude: 77.59 },
            restaurantLocation: { latitude: 12.975, longitude: 77.606 },
            destinationLocation: null
        });
        expect(missingDest).toBeNull();
    });

    it("supports swapping in a custom RoutingEtaProvider", async () => {
        const customEstimate = jest.fn<RoutingEtaProvider["estimate"]>().mockResolvedValue({
            phase: "TO_CUSTOMER",
            minutes: 7,
            distanceKm: 2.1,
            estimatedArrivalAt: "2026-12-24T12:07:00.000Z",
            source: "ROUTING_PROVIDER",
            computedAt: "2026-12-24T12:00:00.000Z"
        });

        setRoutingEtaProvider({ estimate: customEstimate });
        expect(getRoutingEtaProvider().estimate).toBe(customEstimate);

        const eta = await computeDeliveryEta({
            deliveryStatus: DeliveryStatus.PICKED_UP,
            riderLocation: { latitude: 12.97, longitude: 77.59 },
            restaurantLocation: { latitude: 12.975, longitude: 77.606 },
            destinationLocation: { latitude: 12.9716, longitude: 77.6412 }
        });

        expect(customEstimate).toHaveBeenCalledTimes(1);
        expect(eta?.source).toBe("ROUTING_PROVIDER");
        expect(eta?.minutes).toBe(7);
    });
});
