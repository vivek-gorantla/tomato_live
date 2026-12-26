import { OrderStatus } from "../../src/generated/prisma/enums.js";
import {
    evaluateBatchForCandidate,
    rankCandidatesWithBatching
} from "../../src/modules/dispatch/batching.service.js";
import type { EligibleRider } from "../../src/modules/dispatch/dispatch.types.js";

describe("route-aware 2-order batching", () => {
    const restA = { latitude: 12.9716, longitude: 77.5946 };
    const restSame = { latitude: 12.9717, longitude: 77.5947 }; // ~15m away
    const restFar = { latitude: 13.0200, longitude: 77.6400 }; // ~7.3km away

    const dropoff1 = { latitude: 12.9800, longitude: 77.6000 }; // ~1.1km NE
    const dropoff2SameCorridor = { latitude: 12.9850, longitude: 77.6040 }; // further NE
    const dropoff2Opposite = { latitude: 12.9300, longitude: 77.5600 }; // ~6km SW

    const busyRider: EligibleRider = {
        riderId: "prof-busy",
        userId: "user-busy",
        distanceKm: 0.4,
        activeOrderCount: 1,
        availableCapacity: 1
    };

    const idleRiderFar: EligibleRider = {
        riderId: "prof-idle",
        userId: "user-idle",
        distanceKm: 3.5,
        activeOrderCount: 0,
        availableCapacity: 2
    };

    it("batches a second order from the same restaurant along the same corridor", () => {
        const result = evaluateBatchForCandidate({
            rider: busyRider,
            riderToNewPickupKm: busyRider.distanceKm,
            newOrderId: "order-2",
            newPickup: restSame,
            newDropoff: dropoff2SameCorridor,
            activeOrders: [
                {
                    orderId: "order-1",
                    status: OrderStatus.READY_FOR_PICKUP,
                    pickup: restA,
                    dropoff: dropoff1
                }
            ]
        });

        expect(result.compatible).toBe(true);
        expect(result.isBatched).toBe(true);
        expect(result.sameRestaurant).toBe(true);
        expect(result.stopSequence).toHaveLength(4);
        expect(result.stopSequence[0].type).toBe("PICKUP");
        expect(result.stopSequence[1].type).toBe("PICKUP");
        expect(result.addedDetourKm).toBeLessThan(1.0);
    });

    it("rejects batching when the second pickup is too far away", () => {
        const result = evaluateBatchForCandidate({
            rider: busyRider,
            riderToNewPickupKm: busyRider.distanceKm,
            newOrderId: "order-2",
            newPickup: restFar,
            newDropoff: dropoff2SameCorridor,
            activeOrders: [
                {
                    orderId: "order-1",
                    status: OrderStatus.READY_FOR_PICKUP,
                    pickup: restA,
                    dropoff: dropoff1
                }
            ]
        });

        expect(result.compatible).toBe(false);
        expect(result.reason).toBe("PICKUP_TOO_FAR");
    });

    it("rejects batching when dropoffs diverge in opposite directions", () => {
        const result = evaluateBatchForCandidate({
            rider: busyRider,
            riderToNewPickupKm: busyRider.distanceKm,
            newOrderId: "order-2",
            newPickup: restSame,
            newDropoff: dropoff2Opposite,
            activeOrders: [
                {
                    orderId: "order-1",
                    status: OrderStatus.READY_FOR_PICKUP,
                    pickup: restA,
                    dropoff: dropoff1
                }
            ]
        });

        expect(result.compatible).toBe(false);
        expect(result.reason).toBe("DROPOFF_TOO_FAR");
    });

    it("prefers a nearby same-restaurant batched rider over a much farther idle rider", () => {
        const ranked = rankCandidatesWithBatching({
            candidates: [busyRider, idleRiderFar],
            newOrderId: "order-2",
            newPickup: restSame,
            newDropoff: dropoff2SameCorridor,
            activeRoutesByUserId: new Map([
                [
                    busyRider.userId,
                    [
                        {
                            orderId: "order-1",
                            status: OrderStatus.READY_FOR_PICKUP,
                            pickup: restA,
                            dropoff: dropoff1
                        }
                    ]
                ]
            ])
        });

        expect(ranked.map((r) => r.userId)).toEqual(["user-busy", "user-idle"]);
        expect(ranked[0].batch.isBatched).toBe(true);
    });

    it("excludes an incompatible busy rider when a compatible idle rider exists", () => {
        const ranked = rankCandidatesWithBatching({
            candidates: [busyRider, idleRiderFar],
            newOrderId: "order-2",
            newPickup: restSame,
            newDropoff: dropoff2Opposite,
            activeRoutesByUserId: new Map([
                [
                    busyRider.userId,
                    [
                        {
                            orderId: "order-1",
                            status: OrderStatus.READY_FOR_PICKUP,
                            pickup: restA,
                            dropoff: dropoff1
                        }
                    ]
                ]
            ])
        });

        expect(ranked.map((r) => r.userId)).toEqual(["user-idle"]);
    });

    it("allows wider detour under surge extraDetourKm", () => {
        const normal = evaluateBatchForCandidate({
            rider: busyRider,
            riderToNewPickupKm: 0.4,
            newOrderId: "order-2",
            newPickup: restSame,
            newDropoff: { latitude: 13.012, longitude: 77.616 }, // ~3.95km from dropoff1
            activeOrders: [
                {
                    orderId: "order-1",
                    status: OrderStatus.READY_FOR_PICKUP,
                    pickup: restA,
                    dropoff: dropoff1
                }
            ]
        });
        expect(normal.compatible).toBe(false);

        const surge = evaluateBatchForCandidate({
            rider: busyRider,
            riderToNewPickupKm: 0.4,
            newOrderId: "order-2",
            newPickup: restSame,
            newDropoff: { latitude: 13.012, longitude: 77.616 },
            activeOrders: [
                {
                    orderId: "order-1",
                    status: OrderStatus.READY_FOR_PICKUP,
                    pickup: restA,
                    dropoff: dropoff1
                }
            ],
            extraDetourKm: 1.5
        });
        expect(surge.compatible).toBe(true);
    });
});
