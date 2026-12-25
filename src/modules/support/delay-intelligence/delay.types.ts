import type { DelayReason } from "../../../generated/prisma/enums.js";
import type {
    DeliveryOfferStatus,
    DeliveryStatus,
    OrderStatus,
    OutboxStatus
} from "../../../generated/prisma/enums.js";

export interface DelayAnalysisOrderInput {
    id: string;
    status: OrderStatus;
    createdAt: Date;
    deliveryLatitude: number | null;
    deliveryLongitude: number | null;
    restaurant: {
        id: string;
        latitude: number | null;
        longitude: number | null;
    };
    statusHistory: Array<{
        previousStatus: OrderStatus | null;
        newStatus: OrderStatus;
        createdAt: Date;
    }>;
    delivery: {
        status: DeliveryStatus;
        assignedAt: Date;
        arrivedAtRestaurantAt: Date | null;
        pickedUpAt: Date | null;
        deliveredAt: Date | null;
        cancelledAt: Date | null;
    } | null;
    deliveryOffers: Array<{
        status: DeliveryOfferStatus;
        createdAt: Date;
        respondedAt: Date | null;
        expiresAt: Date;
    }>;
    outboxEvents: Array<{
        eventType: string;
        status: OutboxStatus;
        attempts: number;
        createdAt: Date;
        publishedAt: Date | null;
        lastError: string | null;
    }>;
}

export interface StageDelayMetric {
    actualMinutes: number | null;
    expectedMinutes: number;
    delayMinutes: number;
    inProgress: boolean;
    breached: boolean;
}

export interface DelayMetrics {
    orderId: string;
    orderStatus: OrderStatus;
    evaluatedAt: string;
    hasSufficientData: boolean;
    totalDelayMinutes: number;
    preparation: StageDelayMetric;
    riderAssignment: StageDelayMetric & {
        offerCount: number;
        expiredOfferCount: number;
        rejectedOfferCount: number;
    };
    riderPickup: StageDelayMetric;
    deliveryTransit: StageDelayMetric & {
        distanceKm: number | null;
        expectedSource: "HAVERSINE_ESTIMATE" | "DEFAULT_THRESHOLD";
    };
    dispatchInfra: {
        hasSystemSignal: boolean;
        outboxEventCount: number;
        maxPublishLagSeconds: number | null;
        maxAttempts: number;
        hasFailedOutbox: boolean;
        lastError: string | null;
    };
    candidateReasons: Exclude<DelayReason, "NONE" | "UNKNOWN">[];
    deterministicPrimaryReason: DelayReason;
    deterministicContributingReasons: DelayReason[];
    deterministicEvidence: string[];
}

export interface AiDelayClassificationOutput {
    primaryReason: DelayReason;
    contributingReasons: DelayReason[];
    confidence: number;
    evidence: string[];
}
