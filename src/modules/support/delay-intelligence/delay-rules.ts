import {
    DelayReason,
    DeliveryOfferStatus,
    OrderStatus,
    OutboxStatus
} from "../../../generated/prisma/enums.js";
import { DISPATCH_EVENTS } from "../../dispatch/dispatch.constants.js";
import { haversineDistanceKm } from "../../tracking/eta.service.js";
import { ETA_CONFIG } from "../../tracking/tracking.constants.js";
import { DELAY_SLA_CONFIG } from "../support.constants.js";
import type { DelayAnalysisOrderInput, DelayMetrics } from "./delay.types.js";

function findFirstTimestamp(
    history: Array<{ newStatus: OrderStatus; createdAt: Date }>,
    status: OrderStatus
): Date | null {
    return history.find((entry) => entry.newStatus === status)?.createdAt ?? null;
}

function diffMinutes(from: Date, to: Date): number {
    return Math.max(0, Math.round((to.getTime() - from.getTime()) / 60_000));
}

function diffSeconds(from: Date, to: Date): number {
    return Math.max(0, Math.round((to.getTime() - from.getTime()) / 1_000));
}

function computeExpectedTransitMinutes(order: DelayAnalysisOrderInput): {
    expectedMinutes: number;
    distanceKm: number | null;
    expectedSource: "HAVERSINE_ESTIMATE" | "DEFAULT_THRESHOLD";
} {
    const rLat = order.restaurant.latitude;
    const rLng = order.restaurant.longitude;
    const dLat = order.deliveryLatitude;
    const dLng = order.deliveryLongitude;

    if (rLat !== null && rLng !== null && dLat !== null && dLng !== null) {
        const straightLineKm = haversineDistanceKm(
            { latitude: rLat, longitude: rLng },
            { latitude: dLat, longitude: dLng }
        );
        const roadKm = Number((straightLineKm * ETA_CONFIG.URBAN_ROAD_FACTOR).toFixed(2));
        const travelMinutes = (roadKm / ETA_CONFIG.DEFAULT_CITY_SPEED_KMH) * 60;
        const expectedMinutes = Math.max(
            5,
            Math.ceil(travelMinutes + DELAY_SLA_CONFIG.EXPECTED_TRANSIT_BUFFER_MINUTES)
        );
        return {
            expectedMinutes,
            distanceKm: roadKm,
            expectedSource: "HAVERSINE_ESTIMATE"
        };
    }

    return {
        expectedMinutes: DELAY_SLA_CONFIG.DEFAULT_EXPECTED_TRANSIT_MINUTES,
        distanceKm: null,
        expectedSource: "DEFAULT_THRESHOLD"
    };
}

export function calculateDelayMetrics(
    order: DelayAnalysisOrderInput,
    now: Date = new Date()
): DelayMetrics {
    const tolerance = DELAY_SLA_CONFIG.DELAY_THRESHOLD_TOLERANCE_MINUTES;

    const placedAt =
        findFirstTimestamp(order.statusHistory, OrderStatus.PLACED) ?? order.createdAt;
    const confirmedAt = findFirstTimestamp(order.statusHistory, OrderStatus.CONFIRMED);
    const preparingAt = findFirstTimestamp(order.statusHistory, OrderStatus.PREPARING);
    const readyForPickupAt = findFirstTimestamp(
        order.statusHistory,
        OrderStatus.READY_FOR_PICKUP
    );
    const outForDeliveryAt = findFirstTimestamp(
        order.statusHistory,
        OrderStatus.OUT_FOR_DELIVERY
    );
    const deliveredAt =
        order.delivery?.deliveredAt ??
        findFirstTimestamp(order.statusHistory, OrderStatus.DELIVERED);

    const assignedAt = order.delivery?.assignedAt ?? null;
    const pickedUpAt = order.delivery?.pickedUpAt ?? outForDeliveryAt;

    // 1. Restaurant preparation stage
    const prepStart = preparingAt ?? confirmedAt ?? placedAt;
    const prepExpected = DELAY_SLA_CONFIG.EXPECTED_PREPARATION_MINUTES;
    let prepActual: number | null = null;
    let prepInProgress = false;

    if (readyForPickupAt) {
        prepActual = diffMinutes(prepStart, readyForPickupAt);
    } else if (
        order.status === OrderStatus.CONFIRMED ||
        order.status === OrderStatus.PREPARING
    ) {
        prepActual = diffMinutes(prepStart, now);
        prepInProgress = true;
    }

    const prepDelay = prepActual !== null ? Math.max(0, prepActual - prepExpected) : 0;
    const prepBreached = prepDelay > tolerance;

    // 2. Dispatch & rider assignment stage
    const assignExpected = DELAY_SLA_CONFIG.EXPECTED_RIDER_ASSIGNMENT_MINUTES;
    let assignActual: number | null = null;
    let assignInProgress = false;

    if (readyForPickupAt && assignedAt) {
        assignActual = diffMinutes(readyForPickupAt, assignedAt);
    } else if (readyForPickupAt && order.status === OrderStatus.READY_FOR_PICKUP && !assignedAt) {
        assignActual = diffMinutes(readyForPickupAt, now);
        assignInProgress = true;
    }

    const assignDelay =
        assignActual !== null ? Math.max(0, assignActual - assignExpected) : 0;
    const assignBreached = assignDelay > tolerance;

    const offerCount = order.deliveryOffers.length;
    const expiredOfferCount = order.deliveryOffers.filter(
        (o) => o.status === DeliveryOfferStatus.EXPIRED
    ).length;
    const rejectedOfferCount = order.deliveryOffers.filter(
        (o) => o.status === DeliveryOfferStatus.REJECTED
    ).length;

    // 3. System / dispatch infrastructure signals from OutboxEvent
    const dispatchEvents = order.outboxEvents.filter(
        (ev) => ev.eventType === DISPATCH_EVENTS.ORDER_READY_FOR_PICKUP
    );
    let maxPublishLagSeconds: number | null = null;
    let maxAttempts = 0;
    let hasFailedOutbox = false;
    let lastError: string | null = null;

    for (const ev of dispatchEvents) {
        if (ev.attempts > maxAttempts) {
            maxAttempts = ev.attempts;
        }
        if (ev.status === OutboxStatus.FAILED) {
            hasFailedOutbox = true;
        }
        if (ev.lastError) {
            lastError = ev.lastError;
        }
        const lagEnd = ev.publishedAt ?? (ev.status === OutboxStatus.PENDING ? now : null);
        if (lagEnd) {
            const lag = diffSeconds(ev.createdAt, lagEnd);
            if (maxPublishLagSeconds === null || lag > maxPublishLagSeconds) {
                maxPublishLagSeconds = lag;
            }
        }
    }

    const hasSystemSignal =
        hasFailedOutbox ||
        maxAttempts > 1 ||
        (maxPublishLagSeconds !== null &&
            maxPublishLagSeconds > DELAY_SLA_CONFIG.OUTBOX_DISPATCH_LAG_SECONDS);

    // 4. Rider pickup stage (assigned -> picked up)
    const pickupExpected = DELAY_SLA_CONFIG.EXPECTED_RIDER_PICKUP_MINUTES;
    let pickupActual: number | null = null;
    let pickupInProgress = false;

    if (assignedAt && pickedUpAt) {
        pickupActual = diffMinutes(assignedAt, pickedUpAt);
    } else if (assignedAt && order.status === OrderStatus.READY_FOR_PICKUP && !pickedUpAt) {
        pickupActual = diffMinutes(assignedAt, now);
        pickupInProgress = true;
    }

    const pickupDelay =
        pickupActual !== null ? Math.max(0, pickupActual - pickupExpected) : 0;
    const pickupBreached = pickupDelay > tolerance;

    // 5. Delivery transit stage (picked up -> delivered)
    const transitExpectedMeta = computeExpectedTransitMinutes(order);
    let transitActual: number | null = null;
    let transitInProgress = false;

    if (pickedUpAt && deliveredAt) {
        transitActual = diffMinutes(pickedUpAt, deliveredAt);
    } else if (pickedUpAt && order.status === OrderStatus.OUT_FOR_DELIVERY && !deliveredAt) {
        transitActual = diffMinutes(pickedUpAt, now);
        transitInProgress = true;
    }

    const transitDelay =
        transitActual !== null
            ? Math.max(0, transitActual - transitExpectedMeta.expectedMinutes)
            : 0;
    const transitBreached = transitDelay > tolerance;

    // Collect breached candidates with objective delay minutes & evidence.
    const candidates: Array<{
        reason: Exclude<DelayReason, "NONE" | "UNKNOWN">;
        delayMinutes: number;
        evidence: string;
    }> = [];

    if (prepBreached) {
        candidates.push({
            reason: DelayReason.RESTAURANT_PREPARATION,
            delayMinutes: prepDelay,
            evidence: `Preparation exceeded expected ${prepExpected} minutes by ${prepDelay} minutes (${prepActual} minutes actual${prepInProgress ? ", still in progress" : ""}).`
        });
    }

    if (assignBreached && hasSystemSignal) {
        candidates.push({
            reason: DelayReason.SYSTEM_DISPATCH,
            delayMinutes: assignDelay,
            evidence: `Dispatch outbox event showed infrastructure delay (attempts: ${maxAttempts}, publish lag: ${maxPublishLagSeconds ?? "unknown"}s, failed: ${hasFailedOutbox}), contributing to a ${assignDelay}-minute assignment delay.`
        });
    } else if (assignBreached) {
        const offerContext =
            offerCount > 0
                ? ` (${offerCount} offers sent, ${expiredOfferCount} expired, ${rejectedOfferCount} rejected)`
                : " (no delivery offers created)";
        candidates.push({
            reason: DelayReason.RIDER_ASSIGNMENT,
            delayMinutes: assignDelay,
            evidence: `Rider assignment exceeded expected ${assignExpected} minutes by ${assignDelay} minutes (${assignActual} minutes actual${assignInProgress ? ", still waiting" : ""})${offerContext}.`
        });
    } else if (hasSystemSignal) {
        candidates.push({
            reason: DelayReason.SYSTEM_DISPATCH,
            delayMinutes:
                maxPublishLagSeconds !== null ? Math.ceil(maxPublishLagSeconds / 60) : 0,
            evidence: `Dispatch outbox processing issue detected (attempts: ${maxAttempts}, publish lag: ${maxPublishLagSeconds ?? "unknown"}s, failed: ${hasFailedOutbox}${lastError ? `, error: ${lastError}` : ""}).`
        });
    }

    if (pickupBreached) {
        candidates.push({
            reason: DelayReason.RIDER_PICKUP,
            delayMinutes: pickupDelay,
            evidence: `Rider pickup exceeded expected ${pickupExpected} minutes by ${pickupDelay} minutes (${pickupActual} minutes actual${pickupInProgress ? ", not yet picked up" : ""}).`
        });
    }

    if (transitBreached) {
        candidates.push({
            reason: DelayReason.DELIVERY_TRANSIT,
            delayMinutes: transitDelay,
            evidence: `Delivery transit exceeded expected ${transitExpectedMeta.expectedMinutes} minutes by ${transitDelay} minutes (${transitActual} minutes actual${transitInProgress ? ", still in transit" : ""}).`
        });
    }

    // Sort strongest objective breach first.
    candidates.sort((a, b) => b.delayMinutes - a.delayMinutes);

    const hasAnyMeasuredStage =
        prepActual !== null ||
        assignActual !== null ||
        pickupActual !== null ||
        transitActual !== null;

    // A cancelled/rejected or historical order missing lifecycle timestamps has insufficient data.
    const hasMissingKeyDeliveredData =
        order.status === OrderStatus.DELIVERED &&
        (!readyForPickupAt || !assignedAt || !pickedUpAt || !deliveredAt);

    const hasSufficientData =
        candidates.length > 0 || (hasAnyMeasuredStage && !hasMissingKeyDeliveredData);

    const stageDelaySum = prepDelay + assignDelay + pickupDelay + transitDelay;
    const totalDelayMinutes =
        stageDelaySum > 0
            ? stageDelaySum
            : candidates[0]?.delayMinutes ?? 0;

    let deterministicPrimaryReason: DelayReason = DelayReason.UNKNOWN;
    let deterministicContributingReasons: DelayReason[] = [];

    if (candidates.length > 0) {
        deterministicPrimaryReason = candidates[0].reason;
        deterministicContributingReasons = candidates.slice(1).map((c) => c.reason);
    } else if (hasSufficientData) {
        deterministicPrimaryReason = DelayReason.NONE;
    }

    return {
        orderId: order.id,
        orderStatus: order.status,
        evaluatedAt: now.toISOString(),
        hasSufficientData,
        totalDelayMinutes,
        preparation: {
            actualMinutes: prepActual,
            expectedMinutes: prepExpected,
            delayMinutes: prepDelay,
            inProgress: prepInProgress,
            breached: prepBreached
        },
        riderAssignment: {
            actualMinutes: assignActual,
            expectedMinutes: assignExpected,
            delayMinutes: assignDelay,
            inProgress: assignInProgress,
            breached: assignBreached,
            offerCount,
            expiredOfferCount,
            rejectedOfferCount
        },
        riderPickup: {
            actualMinutes: pickupActual,
            expectedMinutes: pickupExpected,
            delayMinutes: pickupDelay,
            inProgress: pickupInProgress,
            breached: pickupBreached
        },
        deliveryTransit: {
            actualMinutes: transitActual,
            expectedMinutes: transitExpectedMeta.expectedMinutes,
            delayMinutes: transitDelay,
            inProgress: transitInProgress,
            breached: transitBreached,
            distanceKm: transitExpectedMeta.distanceKm,
            expectedSource: transitExpectedMeta.expectedSource
        },
        dispatchInfra: {
            hasSystemSignal,
            outboxEventCount: dispatchEvents.length,
            maxPublishLagSeconds,
            maxAttempts,
            hasFailedOutbox,
            lastError
        },
        candidateReasons: candidates.map((c) => c.reason),
        deterministicPrimaryReason,
        deterministicContributingReasons,
        deterministicEvidence: candidates.map((c) => c.evidence)
    };
}
