import type {
  DeliveryOffer,
  LatLng,
  MenuItem,
  Order,
  Restaurant,
  UserRole,
} from "../types";
import type {
  BackendMenuResponse,
  BackendOrderDetail,
  BackendOrderSummary,
  BackendPendingOffer,
  BackendRestaurant,
} from "./apiClient";

const COVER_IMAGES = [
  "https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=1200&q=80",
  "https://images.unsplash.com/photo-1589302168068-964664d93dc0?auto=format&fit=crop&w=1200&q=80",
  "https://images.unsplash.com/photo-1555939594-58d7cb561ad1?auto=format&fit=crop&w=1200&q=80",
  "https://images.unsplash.com/photo-1540189549336-e6e99c3679fe?auto=format&fit=crop&w=1200&q=80",
  "https://images.unsplash.com/photo-1567620905732-2d1ec7ab7445?auto=format&fit=crop&w=1200&q=80",
  "https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=1200&q=80",
];

const FOOD_IMAGES = [
  "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80",
  "https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=800&q=80",
  "https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=800&q=80",
  "https://images.unsplash.com/photo-1574071318508-1cdbab80d002?auto=format&fit=crop&w=800&q=80",
  "https://images.unsplash.com/photo-1550547660-d9450f859349?auto=format&fit=crop&w=800&q=80",
];

const CUISINE_SETS = [
  ["North Indian", "Biryani", "Live Kitchen"],
  ["South Indian", "Dosa", "Coastal"],
  ["Wood-Fired", "Italian", "Artisan"],
  ["Asian Bowls", "Ramen", "Dimsum"],
  ["Tandoor", "Rolls", "Kebab"],
];

function hashIndex(id: string, mod: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) {
    h = (h * 31 + id.charCodeAt(i)) | 0;
  }
  return Math.abs(h) % mod;
}

const BENGALURU_CENTER: LatLng = { lat: 12.9716, lng: 77.5946 };

export function isValidNearBengaluru(lat: number | null, lng: number | null): boolean {
  if (lat === null || lng === null) return false;
  return Math.abs(lat - BENGALURU_CENTER.lat) < 1 && Math.abs(lng - BENGALURU_CENTER.lng) < 1;
}

export function mapBackendRestaurant(r: BackendRestaurant): Restaurant {
  const idx = hashIndex(r.id, COVER_IMAGES.length);
  const cIdx = hashIndex(r.id, CUISINE_SETS.length);
  const hasRealCoords = r.latitude !== null && r.longitude !== null;
  const location: LatLng = hasRealCoords
    ? { lat: r.latitude!, lng: r.longitude! }
    : BENGALURU_CENTER;

  return {
    id: r.id,
    name: r.name,
    tagline: r.description ?? "Connected to live Tomato Live kitchen dispatch",
    cuisines: CUISINE_SETS[cIdx],
    rating: Number((4.3 + (idx % 6) * 0.1).toFixed(1)),
    ratingCount: 180 + idx * 95,
    deliveryMinutes: 20 + (idx % 4) * 5,
    deliveryFeePaise: 3500,
    costForTwoPaise: 60000 + idx * 10000,
    distanceKm: Number((1.1 + idx * 0.4).toFixed(1)),
    address: r.address,
    location,
    coverImage: COVER_IMAGES[idx],
    offerBadge: idx % 2 === 0 ? "LIVE DISPATCH" : "FAST DELIVERY",
    isOpen: r.isActive,
    isFeatured: idx < 3,
    openHours: "9:00 AM – 11:30 PM",
  };
}

export function mapBackendMenu(menu: BackendMenuResponse): MenuItem[] {
  const items: MenuItem[] = [];
  for (const cat of menu.categories) {
    for (const item of cat.items) {
      const idx = hashIndex(item.id, FOOD_IMAGES.length);
      items.push({
        id: item.id,
        restaurantId: menu.restaurant.id,
        category: cat.name,
        name: item.name,
        description: item.description ?? "Prepared fresh to order.",
        pricePaise: item.pricePaise,
        isVeg: !/chicken|mutton|prawn|fish|lamb|egg|beef/i.test(item.name),
        isBestseller: cat.sortOrder <= 1,
        isAvailable: item.isAvailable,
        image: FOOD_IMAGES[idx],
      });
    }
  }
  return items;
}

export function shortOrderCode(orderId: string): string {
  return `TL-${orderId.slice(0, 6).toUpperCase()}`;
}

export function mapBackendOrderDetail(
  detail: BackendOrderDetail,
  restaurantLookup?: Restaurant
): Order {
  const restLoc = restaurantLookup?.location ?? BENGALURU_CENTER;
  const destLoc: LatLng =
    detail.deliveryLatitude !== null && detail.deliveryLongitude !== null
      ? { lat: detail.deliveryLatitude, lng: detail.deliveryLongitude }
      : { lat: restLoc.lat + 0.012, lng: restLoc.lng + 0.01 };

  const subtotal = detail.items.reduce((s, i) => s + i.subtotalPaise, 0);
  const fee = Math.max(0, detail.totalAmountPaise - subtotal);
  const isPaid = detail.status !== "PLACED";

  return {
    id: detail.id,
    code: shortOrderCode(detail.id),
    customerId: detail.customerId,
    customerName: "Live Customer",
    restaurantId: detail.restaurantId,
    restaurantName: restaurantLookup?.name ?? `Kitchen ${detail.restaurantId.slice(0, 6)}`,
    restaurantLocation: restLoc,
    restaurantAddress: restaurantLookup?.address ?? "Restaurant location",
    riderId: detail.riderId,
    deliveryAddress: detail.deliveryAddress,
    deliveryLocation: destLoc,
    items: detail.items.map((i) => ({
      menuItemId: i.menuItemId,
      itemName: i.itemName,
      quantity: i.quantity,
      unitPricePaise: i.unitPricePaise,
      subtotalPaise: i.subtotalPaise,
    })),
    subtotalPaise: subtotal || detail.totalAmountPaise,
    deliveryFeePaise: fee,
    taxPaise: 0,
    discountPaise: 0,
    totalAmountPaise: detail.totalAmountPaise,
    status: detail.status,
    deliveryStatus: detail.riderId
      ? detail.status === "DELIVERED"
        ? "DELIVERED"
        : detail.status === "OUT_FOR_DELIVERY"
          ? "PICKED_UP"
          : "ASSIGNED"
      : null,
    paymentStatus: isPaid ? "SUCCEEDED" : "PENDING",
    paymentMethod: "MOCK_UPI",
    etaMinutes: detail.status === "DELIVERED" ? 0 : null,
    distanceRemainingKm: detail.status === "DELIVERED" ? 0 : null,
    riderLocation: null,
    riderTrail: [],
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
    notes: detail.notes ?? undefined,
    timeline: (detail.statusHistory ?? []).map((h) => ({
      status: h.newStatus,
      timestamp: h.createdAt,
      note: h.note ?? `Transitioned to ${h.newStatus.replace(/_/g, " ")}`,
      actorRole: "SYSTEM" as UserRole | "SYSTEM",
    })),
  };
}

export function mapBackendOrderSummary(
  sum: BackendOrderSummary,
  restaurantLookup?: Restaurant
): Order {
  const restLoc = restaurantLookup?.location ?? BENGALURU_CENTER;
  return {
    id: sum.id,
    code: shortOrderCode(sum.id),
    customerId: sum.customerId,
    customerName: "Live Customer",
    restaurantId: sum.restaurantId,
    restaurantName: sum.restaurant?.name ?? restaurantLookup?.name ?? `Kitchen ${sum.restaurantId.slice(0, 6)}`,
    restaurantLocation: restLoc,
    restaurantAddress: restaurantLookup?.address ?? "Restaurant location",
    riderId: sum.riderId,
    deliveryAddress: sum.deliveryAddress,
    deliveryLocation: { lat: restLoc.lat + 0.012, lng: restLoc.lng + 0.01 },
    items: [],
    subtotalPaise: sum.totalAmountPaise,
    deliveryFeePaise: 0,
    taxPaise: 0,
    discountPaise: 0,
    totalAmountPaise: sum.totalAmountPaise,
    status: sum.status,
    deliveryStatus: sum.riderId
      ? sum.status === "DELIVERED"
        ? "DELIVERED"
        : sum.status === "OUT_FOR_DELIVERY"
          ? "PICKED_UP"
          : "ASSIGNED"
      : null,
    paymentStatus: sum.status === "PLACED" ? "PENDING" : "SUCCEEDED",
    paymentMethod: "MOCK_UPI",
    etaMinutes: null,
    distanceRemainingKm: null,
    riderLocation: null,
    riderTrail: [],
    createdAt: sum.createdAt,
    updatedAt: sum.updatedAt,
    timeline: [
      {
        status: sum.status,
        timestamp: sum.updatedAt,
        note: `Current status: ${sum.status.replace(/_/g, " ")}`,
        actorRole: "SYSTEM",
      },
    ],
  };
}

export function mapBackendOffer(
  raw: BackendPendingOffer,
  riderId: string,
  order?: Order
): DeliveryOffer {
  return {
    id: raw.offer_id,
    orderId: raw.order_id,
    orderCode: order?.code ?? shortOrderCode(raw.order_id),
    riderId,
    restaurantName: order?.restaurantName ?? "Tomato Live Kitchen",
    restaurantAddress: order?.restaurantAddress ?? "Pickup location",
    restaurantLocation: order?.restaurantLocation ?? BENGALURU_CENTER,
    customerAddress: order?.deliveryAddress ?? "Customer destination",
    customerLocation: order?.deliveryLocation ?? {
      lat: BENGALURU_CENTER.lat + 0.012,
      lng: BENGALURU_CENTER.lng + 0.01,
    },
    distanceKm: order?.distanceRemainingKm ?? 1.8,
    itemCount: order?.items.reduce((s, i) => s + i.quantity, 0) || 1,
    payoutPaise: 8500,
    status: (raw.status as DeliveryOffer["status"]) ?? "PENDING",
    expiresAt: raw.expires_at ?? new Date(Date.now() + 30_000).toISOString(),
    createdAt: new Date().toISOString(),
  };
}
