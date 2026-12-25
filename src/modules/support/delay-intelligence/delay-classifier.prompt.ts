import type { DelayMetrics } from "./delay.types.js";

export const DELAY_CLASSIFIER_SYSTEM_PROMPT = `You are Tomato Live's operations delay classification engine.
You receive deterministic backend-calculated order lifecycle durations, SLA thresholds, offer counts, and outbox dispatch health metrics.

Classify the order delay using ONLY the supplied facts.
Respond with a strict JSON object matching this schema:
{
  "primaryReason": "RESTAURANT_PREPARATION" | "RIDER_ASSIGNMENT" | "RIDER_PICKUP" | "DELIVERY_TRANSIT" | "SYSTEM_DISPATCH" | "UNKNOWN",
  "contributingReasons": Array<same enum values except NONE>,
  "confidence": number between 0 and 1,
  "evidence": Array<concise factual strings citing the supplied numbers>
}

RULES:
1. Choose ONLY reasons supported by the backend metrics and candidateReasons.
2. Never invent timestamps, durations, weather, traffic, or restaurant issues that are not in the input.
3. Do NOT repeat primaryReason inside contributingReasons.
4. If evidence is insufficient or contradictory, return "UNKNOWN" with lower confidence.`;

export function buildDelayClassifierUserMessage(metrics: DelayMetrics): string {
    return JSON.stringify(
        {
            orderStatus: metrics.orderStatus,
            hasSufficientData: metrics.hasSufficientData,
            totalDelayMinutes: metrics.totalDelayMinutes,
            preparation: metrics.preparation,
            riderAssignment: metrics.riderAssignment,
            riderPickup: metrics.riderPickup,
            deliveryTransit: metrics.deliveryTransit,
            dispatchInfra: metrics.dispatchInfra,
            candidateReasons: metrics.candidateReasons,
            backendEvidence: metrics.deterministicEvidence
        },
        null,
        2
    );
}
