import type { DeliveryOffer, MenuItem, Order, Restaurant, Rider, SurgeLevel } from "../types";
import { getApiBaseUrl } from "./apiClient";

/**
 * Clean frontend API adapter boundary.
 * Defaults to live mode connected to the deployed Railway backend.
 * Users can also switch to offline mock mode anytime from the Connection modal.
 */
export interface ZoneSurgeSnapshot {
  level: SurgeLevel;
  multiplier: number;
  demandCount: number;
  supplyCount: number;
  recommendedRadiusKm: number;
}

export const apiConfig = {
  baseUrl: getApiBaseUrl(),
  mode: ((import.meta.env.VITE_DATA_MODE as string | undefined) === "mock"
    ? "mock"
    : "live") as "mock" | "live",
};

export function computeLocalSurge(orders: Order[], riders: Rider[]): ZoneSurgeSnapshot {
  const demandCount = orders.filter(
    (o) => o.status === "READY_FOR_PICKUP" && !o.riderId
  ).length;
  const supplyCount = riders.filter((r) => r.status !== "OFFLINE").length;
  const ratio = supplyCount === 0 ? (demandCount > 0 ? 3 : 0) : demandCount / supplyCount;

  if (ratio >= 2.5) return { level: "CRITICAL", multiplier: 2.0, demandCount, supplyCount, recommendedRadiusKm: 12 };
  if (ratio >= 1.5) return { level: "HIGH", multiplier: 1.5, demandCount, supplyCount, recommendedRadiusKm: 9 };
  if (ratio >= 1.0) return { level: "ELEVATED", multiplier: 1.25, demandCount, supplyCount, recommendedRadiusKm: 7 };
  return { level: "NORMAL", multiplier: 1.0, demandCount, supplyCount, recommendedRadiusKm: 5 };
}

export interface SupportAnswer {
  answer: string;
  grounded: boolean;
  toolsCalled: string[];
  sources: string[];
}

/**
 * Grounded offline mock AI support matching the exact response contract of POST /api/support/ask.
 */
export function buildGroundedSupportAnswer(question: string, order: Order | undefined): SupportAnswer {
  if (!order) {
    return {
      answer:
        "I couldn't find an active order matching that reference in your account. Please select an order from your history so I can check live backend data.",
      grounded: true,
      toolsCalled: ["get_order_details"],
      sources: ["order_details"],
    };
  }

  const q = question.toLowerCase();
  const askingLate = q.includes("late") || q.includes("delay") || q.includes("why");

  if (order.status === "DELIVERED") {
    return {
      answer: `Order ${order.code} from ${order.restaurantName} has been delivered to ${order.deliveryAddress}.`,
      grounded: true,
      toolsCalled: ["get_order_details", "get_order_timeline", "get_delivery_status"],
      sources: ["order_details", "order_timeline", "delivery_status"],
    };
  }

  if (order.status === "OUT_FOR_DELIVERY") {
    const etaText =
      order.etaMinutes !== null ? `${order.etaMinutes} min (${order.distanceRemainingKm?.toFixed(1) ?? "—"} km away)` : "being calculated";
    const delayNote =
      askingLate && order.delayReason && order.delayReason !== "NONE"
        ? ` Delay signal: ${order.delayReason.replace(/_/g, " ").toLowerCase()} (+${order.delayMinutes ?? 0} min).`
        : askingLate
          ? " No delay signals are currently recorded for this delivery."
          : "";
    return {
      answer: `Order ${order.code} is picked up and out for delivery with an ETA of ${etaText}.${delayNote}`,
      grounded: true,
      toolsCalled: ["get_order_details", "get_delivery_status", "get_delivery_eta"],
      sources: ["order_details", "delivery_status", "delivery_eta"],
    };
  }

  if (order.status === "READY_FOR_PICKUP") {
    return {
      answer: `Order ${order.code} is prepared and ready for pickup at ${order.restaurantName}. It is currently queued for rider assignment.${
        askingLate ? " Wait time is tied to nearby rider assignment (RIDER_ASSIGNMENT)." : ""
      }`,
      grounded: true,
      toolsCalled: ["get_order_details", "get_order_timeline", "get_delivery_status"],
      sources: ["order_details", "order_timeline", "delivery_status"],
    };
  }

  return {
    answer: `Order ${order.code} is currently ${order.status.replace(/_/g, " ")} at ${order.restaurantName}. No rider has picked it up yet, so live rider ETA is not available yet.`,
    grounded: true,
    toolsCalled: ["get_order_details", "get_order_timeline"],
    sources: ["order_details", "order_timeline"],
  };
}

export type AdapterEntityBundle = {
  restaurants: Restaurant[];
  menuItems: MenuItem[];
  orders: Order[];
  riders: Rider[];
  offers: DeliveryOffer[];
};
