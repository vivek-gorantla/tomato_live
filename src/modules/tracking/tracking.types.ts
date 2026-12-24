import type { DeliveryStatus, OrderStatus, Role } from "../../generated/prisma/enums.js";
import type { SSE_EVENT_TYPES } from "./tracking.constants.js";

export interface TrackingActor {
    id: string;
    role: Role;
}

export interface Coordinates {
    latitude: number;
    longitude: number;
}

export type EtaPhase = "TO_RESTAURANT" | "TO_CUSTOMER" | "COMPLETED";

export type EtaSource = "HAVERSINE_ESTIMATE" | "ROUTING_PROVIDER";

export interface EtaResult {
    phase: EtaPhase;
    minutes: number;
    distanceKm: number;
    estimatedArrivalAt: string;
    source: EtaSource;
    computedAt: string;
}

export interface EtaContext {
    phase: EtaPhase;
    speedMps?: number | null;
    now?: Date;
}

export interface RoutingEtaProvider {
    estimate(
        from: Coordinates,
        to: Coordinates,
        context: EtaContext
    ): Promise<EtaResult>;
}

export interface DeliveryRecord {
    id: string;
    orderId: string;
    riderId: string;
    riderProfileId: string;
    status: DeliveryStatus;
    assignedAt: Date;
    arrivedAtRestaurantAt: Date | null;
    pickedUpAt: Date | null;
    deliveredAt: Date | null;
    cancelledAt: Date | null;
    pickupLatitude: number | null;
    pickupLongitude: number | null;
    dropoffLatitude: number | null;
    dropoffLongitude: number | null;
    lastLatitude: number | null;
    lastLongitude: number | null;
    lastLocationAt: Date | null;
    etaMinutes: number | null;
    distanceRemainingKm: number | null;
    etaUpdatedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
}

export interface DeliveryActionInput {
    latitude?: number;
    longitude?: number;
    note?: string | null;
}

export interface DeliveryActionResult {
    delivery: DeliveryRecord;
    orderStatus: OrderStatus;
}

export interface TrackingLocationSnapshot {
    latitude: number;
    longitude: number;
    heading: number | null;
    speedMps: number | null;
    updatedAt: string;
    isStale: boolean;
}

export interface TrackingSnapshot {
    orderId: string;
    orderStatus: OrderStatus;
    delivery: {
        id: string;
        status: DeliveryStatus;
        assignedAt: string;
        arrivedAtRestaurantAt: string | null;
        pickedUpAt: string | null;
        deliveredAt: string | null;
        cancelledAt: string | null;
    } | null;
    restaurant: {
        id: string;
        name: string;
        address: string;
        latitude: number | null;
        longitude: number | null;
    };
    destination: {
        address: string;
        latitude: number | null;
        longitude: number | null;
    };
    rider: {
        id: string;
        name: string;
        vehicleModel: string;
        vehicleRegistration: string | null;
        location: TrackingLocationSnapshot | null;
    } | null;
    eta: EtaResult | null;
    lastEventId: string | null;
    updatedAt: string;
}

export type SseEventType = (typeof SSE_EVENT_TYPES)[keyof typeof SSE_EVENT_TYPES];

export interface TrackingStreamEvent<TPayload = Record<string, unknown>> {
    id: string;
    seq: number;
    event: SseEventType;
    orderId: string;
    data: TPayload;
    emittedAt: string;
}

export interface LocationHistoryPoint {
    id: string;
    latitude: number;
    longitude: number;
    heading: number | null;
    speedMps: number | null;
    accuracyM: number | null;
    recordedAt: string;
}

export interface LocationHistoryQuery {
    limit: number;
    before?: string;
    after?: string;
}

export interface SseTicketPayload {
    userId: string;
    role: Role;
    orderId: string;
    createdAt: string;
}

export interface RiderLocationTelemetryInput {
    latitude: number;
    longitude: number;
    heading?: number | null;
    speedMps?: number | null;
    accuracyM?: number | null;
    recordedAt?: string;
}

export interface RiderLocationIngestionResult {
    riderId: string;
    latitude: number;
    longitude: number;
    updatedAt: string;
    ignored: boolean;
    reason?: "STALE_LOCATION";
    activeOrderCount: number;
}
