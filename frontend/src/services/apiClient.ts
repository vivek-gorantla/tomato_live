import type { DeliveryStatus, OrderStatus, RiderStatus, UserRole } from "../types";

export const DEFAULT_BACKEND_URL =
  "https://respectful-forgiveness-production-f15da0db.up.railway.app";

export function getApiBaseUrl(): string {
  const raw = import.meta.env.VITE_API_BASE_URL?.trim();
  const base = raw && raw.length > 0 ? raw : DEFAULT_BACKEND_URL;
  return base.replace(/\/+$/, "");
}

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, message: string, code = "API_ERROR", details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface BackendHealth {
  ok: boolean;
  service: string;
  database: string;
  redis: string;
  latencyMs: number;
  checkedAt: string;
  baseUrl: string;
}

export interface BackendUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  phone?: string | null;
  status?: string;
}

export interface AuthResponse {
  user: BackendUser;
  accessToken: string;
  expiresIn: string | number;
}

export interface EvalActorsResponse {
  riders: Array<{ id: string; profile_id: string; token: string; capacity: number }>;
  restaurants: Array<{
    id: string;
    owner_id: string;
    menu_item_id: string;
    token: string;
  }>;
  customers: Array<{ id: string; token: string }>;
}

export interface BackendRestaurant {
  id: string;
  ownerId: string;
  name: string;
  description: string | null;
  address: string;
  latitude: number | null;
  longitude: number | null;
  phone: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BackendMenuResponse {
  restaurant: {
    id: string;
    name: string;
    isActive: boolean;
  };
  categories: Array<{
    id: string;
    name: string;
    description: string | null;
    sortOrder: number;
    items: Array<{
      id: string;
      name: string;
      description: string | null;
      pricePaise: number;
      stockQuantity: number | null;
      isAvailable: boolean;
    }>;
  }>;
}

export interface BackendOrderSummary {
  id: string;
  customerId: string;
  restaurantId: string;
  riderId: string | null;
  totalAmountPaise: number;
  status: OrderStatus;
  deliveryAddress: string;
  createdAt: string;
  updatedAt: string;
  restaurant?: { id: string; name: string };
  itemCount?: number;
}

export interface BackendOrderDetail {
  id: string;
  customerId: string;
  restaurantId: string;
  riderId: string | null;
  totalAmountPaise: number;
  status: OrderStatus;
  deliveryAddress: string;
  deliveryLatitude: number | null;
  deliveryLongitude: number | null;
  notes: string | null;
  rejectionReason?: string | null;
  cancellationReason?: string | null;
  createdAt: string;
  updatedAt: string;
  items: Array<{
    id?: string;
    menuItemId: string;
    itemName: string;
    quantity: number;
    unitPricePaise: number;
    subtotalPaise: number;
  }>;
  statusHistory: Array<{
    id: string;
    previousStatus: OrderStatus | null;
    newStatus: OrderStatus;
    changedBy: string;
    note: string | null;
    createdAt: string;
  }>;
}

export interface BackendCompatOrder {
  id: string;
  status: OrderStatus;
  total: number;
  total_paise?: number;
  customer_id?: string;
  restaurant_id?: string;
  rider_id?: string | null;
  delivery_address?: string;
  delivery_latitude?: number | null;
  delivery_longitude?: number | null;
  items?: Array<{
    menuItemId?: string;
    menu_item_id?: string;
    itemName?: string;
    item_name?: string;
    quantity: number;
    unitPricePaise?: number;
    unit_price_paise?: number;
    subtotalPaise?: number;
    subtotal_paise?: number;
  }>;
  created_at?: string;
  updated_at?: string;
}

export interface BackendTrackingSnapshot {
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
    location: {
      latitude: number;
      longitude: number;
      heading: number | null;
      speedMps: number | null;
      updatedAt: string;
      isStale: boolean;
    } | null;
  } | null;
  eta: {
    phase: "TO_RESTAURANT" | "TO_CUSTOMER" | "COMPLETED";
    minutes: number;
    distanceKm: number;
    estimatedArrivalAt: string;
    source: string;
    computedAt: string;
  } | null;
  lastEventId: string | null;
  updatedAt: string;
}

export interface BackendPendingOffer {
  offer_id: string;
  order_id: string;
  status?: string;
  expires_at?: string;
}

export interface BackendSurgeSnapshot {
  level: "NORMAL" | "ELEVATED" | "HIGH" | "CRITICAL";
  multiplier: number;
  demandCount: number;
  supplyCount: number;
  demandSupplyRatio: number;
  recommendedRadiusKm: number;
  extraBatchDetourKm: number;
  computedAt: string;
}

export interface BackendSupportResponse {
  answer: string;
  orderId: string | null;
  sources: string[];
  grounded: boolean;
  meta: {
    toolsCalled: string[];
    unavailableData: string[];
  };
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  rawBody?: string;
  token?: string | null;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const url = `${getApiBaseUrl()}${path.startsWith("/") ? path : `/${path}`}`;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), opts.timeoutMs ?? 20_000);

  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(opts.headers ?? {}),
  };

  if (opts.token) {
    headers.Authorization = `Bearer ${opts.token}`;
  }
  if (opts.body !== undefined || opts.rawBody !== undefined) {
    headers["Content-Type"] = headers["Content-Type"] ?? "application/json";
  }

  try {
    const res = await fetch(url, {
      method: opts.method ?? "GET",
      headers,
      body:
        opts.rawBody !== undefined
          ? opts.rawBody
          : opts.body !== undefined
            ? JSON.stringify(opts.body)
            : undefined,
      credentials: "include",
      signal: controller.signal,
    });

    const text = await res.text();
    let json: any = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = { message: text };
      }
    }

    if (!res.ok) {
      const msg =
        json?.message ?? json?.error ?? `Request failed with HTTP ${res.status}`;
      const code = json?.code ?? `HTTP_${res.status}`;
      throw new ApiError(res.status, msg, code, json?.details ?? json?.errors);
    }

    return json as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if ((err as Error)?.name === "AbortError") {
      throw new ApiError(408, "Request timed out", "TIMEOUT");
    }
    throw new ApiError(
      0,
      err instanceof Error ? err.message : "Network error reaching backend",
      "NETWORK_ERROR"
    );
  } finally {
    window.clearTimeout(timeout);
  }
}

export const apiClient = {
  async checkHealth(): Promise<BackendHealth> {
    const baseUrl = getApiBaseUrl();
    const started = performance.now();
    const res = await request<{
      success: boolean;
      service: string;
      dependencies: { database: string; redis: string };
    }>("/api/v1/health", { timeoutMs: 8000 });
    return {
      ok: res.success,
      service: res.service,
      database: res.dependencies?.database ?? "unknown",
      redis: res.dependencies?.redis ?? "unknown",
      latencyMs: Math.round(performance.now() - started),
      checkedAt: new Date().toISOString(),
      baseUrl,
    };
  },

  // Auth
  async register(input: { name: string; email: string; password: string; phone?: string }) {
    const res = await request<{ success: true; data: AuthResponse }>(
      "/api/v1/auth/register",
      { method: "POST", body: input }
    );
    return res.data;
  },

  async login(input: { email: string; password: string }) {
    const res = await request<{ success: true; data: AuthResponse }>(
      "/api/v1/auth/login",
      { method: "POST", body: input }
    );
    return res.data;
  },

  async logout(token?: string | null) {
    return request<{ success: true }>("/api/v1/auth/logout", {
      method: "POST",
      token,
    });
  },

  async me(token: string) {
    const res = await request<{ success: true; data: { user: BackendUser } }>(
      "/api/v1/auth/me",
      { token }
    );
    return res.data.user;
  },

  // Eval quick-demo provisioning (only mounted when ENABLE_EVAL_HOOKS=true on backend)
  async provisionEvalActors(input: {
    riders: number;
    restaurants: number;
    customers: number;
    near: { lat: number; lng: number };
    rider_capacity?: number;
  }) {
    return request<EvalActorsResponse>("/api/eval/actors", {
      method: "POST",
      body: { ...input, rider_capacity: input.rider_capacity ?? 2 },
    });
  },

  // Restaurants & Menus
  async listRestaurants(page = 1, limit = 30, search?: string) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    if (search) params.set("search", search);
    const res = await request<{
      success: true;
      data: BackendRestaurant[];
      pagination: { page: number; limit: number; total: number; totalPages: number };
    }>(`/api/v1/restaurants?${params.toString()}`);
    return res;
  },

  async getRestaurantMenu(restaurantId: string) {
    const res = await request<{ success: true; data: BackendMenuResponse }>(
      `/api/v1/restaurants/${restaurantId}/menu`
    );
    return res.data;
  },

  async createMenuCategory(
    restaurantId: string,
    token: string,
    input: { name: string; description?: string; sortOrder?: number }
  ) {
    const res = await request<{ success: true; data: { category: { id: string; name: string } } }>(
      `/api/v1/restaurants/${restaurantId}/menu/categories`,
      { method: "POST", token, body: input }
    );
    return res.data;
  },

  async createMenuItem(
    restaurantId: string,
    token: string,
    input: {
      categoryId: string;
      name: string;
      description?: string;
      pricePaise: number;
      isAvailable?: boolean;
    }
  ) {
    const res = await request<{ success: true; data: { item: { id: string } } }>(
      `/api/v1/restaurants/${restaurantId}/menu/items`,
      { method: "POST", token, body: input }
    );
    return res.data;
  },

  async updateMenuItem(
    restaurantId: string,
    itemId: string,
    token: string,
    patch: {
      name?: string;
      description?: string;
      pricePaise?: number;
      isAvailable?: boolean;
    }
  ) {
    return request<{ success: true; data: unknown }>(
      `/api/v1/restaurants/${restaurantId}/menu/items/${itemId}`,
      { method: "PATCH", token, body: patch }
    );
  },

  // Orders
  async listOrders(token: string, params: { limit?: number; restaurantId?: string } = {}) {
    const qs = new URLSearchParams({ limit: String(params.limit ?? 50) });
    if (params.restaurantId) qs.set("restaurantId", params.restaurantId);
    const res = await request<{
      success: true;
      data: BackendOrderSummary[];
      pagination: { page: number; limit: number; total: number; totalPages: number };
    }>(`/api/v1/orders?${qs.toString()}`, { token });
    return res.data;
  },

  async getOrderDetail(orderId: string, token: string) {
    const res = await request<{ success: true; data: { order: BackendOrderDetail } }>(
      `/api/v1/orders/${orderId}`,
      { token }
    );
    return res.data.order;
  },

  async createOrder(
    token: string,
    idempotencyKey: string,
    input: {
      restaurantId: string;
      items: Array<{ menuItemId: string; quantity: number }>;
      deliveryAddress: string;
      deliveryLatitude: number;
      deliveryLongitude: number;
      notes?: string;
    }
  ) {
    return request<BackendCompatOrder>("/api/orders", {
      method: "POST",
      token,
      headers: { "Idempotency-Key": idempotencyKey },
      body: input,
    });
  },

  async updateOrderStatusCompat(
    orderId: string,
    token: string,
    status: OrderStatus,
    note?: string
  ) {
    return request<BackendCompatOrder>(`/api/orders/${orderId}/status`, {
      method: "POST",
      token,
      body: { status, note },
    });
  },

  async cancelOrder(orderId: string, token: string, reason?: string) {
    const res = await request<{ success: true; data: { order: BackendOrderDetail } }>(
      `/api/v1/orders/${orderId}/cancel`,
      { method: "POST", token, body: { reason } }
    );
    return res.data.order;
  },

  // Payments
  async initiatePayment(token: string, orderId: string, method: "MOCK_UPI" | "MOCK_CARD") {
    const res = await request<{ success: true; data: unknown }>(
      "/api/v1/payments/initiate",
      {
        method: "POST",
        token,
        headers: { "Idempotency-Key": `pay-${orderId}-${Date.now()}` },
        body: { orderId, provider: "MOCK", paymentMethod: method },
      }
    );
    return res.data;
  },

  async sendSignedPaymentWebhook(
    secret: string,
    payload: { id: string; type: "payment.succeeded"; data: { order_id: string; amount: number } }
  ) {
    const raw = JSON.stringify(payload);
    const timestamp = Math.floor(Date.now() / 1000);
    const signedPayload = `${timestamp}.${raw}`;
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(signedPayload));
    const sigHex = Array.from(new Uint8Array(sigBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return request<{ status: string; order_status?: string; order_id?: string }>(
      "/api/payments/webhook",
      {
        method: "POST",
        rawBody: raw,
        headers: {
          "Content-Type": "application/json",
          "X-Signature": `t=${timestamp},v1=${sigHex}`,
        },
      }
    );
  },

  // Tracking & SSE
  async getTrackingSnapshot(orderId: string, token: string) {
    const res = await request<{ success: true; data: BackendTrackingSnapshot }>(
      `/api/v1/tracking/orders/${orderId}`,
      { token }
    );
    return res.data;
  },

  async createSseTicket(orderId: string, token: string) {
    const res = await request<{
      success: true;
      data: { ticket: string; expiresInSeconds?: number };
    }>(`/api/v1/tracking/orders/${orderId}/stream-ticket`, {
      method: "POST",
      token,
    });
    return res.data.ticket;
  },

  getSseStreamUrl(orderId: string, ticket: string): string {
    return `${getApiBaseUrl()}/api/orders/${orderId}/track?ticket=${encodeURIComponent(ticket)}`;
  },

  // Rider
  async setRiderAvailability(token: string, status: "AVAILABLE" | "OFFLINE") {
    return request<{ success: true; data: unknown }>("/api/v1/riders/availability", {
      method: "PATCH",
      token,
      body: { status },
    });
  },

  async postRiderHeartbeat(token: string) {
    return request<{ success: true }>("/api/v1/riders/heartbeat", {
      method: "POST",
      token,
    });
  },

  async postRiderLocation(
    riderId: string,
    token: string,
    coords: { latitude: number; longitude: number; heading?: number; speedMps?: number }
  ) {
    return request<{
      id: string;
      latitude: number;
      longitude: number;
      updated_at: string;
      active_order_count: number;
    }>(`/api/riders/${riderId}/location`, {
      method: "POST",
      token,
      body: {
        ...coords,
        recordedAt: new Date().toISOString(),
      },
    });
  },

  async getRiderOffers(riderId: string, token: string) {
    const res = await request<{ offers: BackendPendingOffer[] }>(
      `/api/riders/${riderId}/offers`,
      { token }
    );
    return res.offers ?? [];
  },

  async acceptRiderOffer(riderId: string, offerId: string, token: string) {
    return request<{ offer_id: string; order_id: string; status: string }>(
      `/api/riders/${riderId}/offers/${offerId}/accept`,
      { method: "POST", token }
    );
  },

  async rejectOffer(offerId: string, token: string) {
    return request<{ success: true }>(`/api/dispatch/offers/${offerId}/reject`, {
      method: "POST",
      token,
    });
  },

  async listActiveDeliveries(token: string) {
    const res = await request<{ success: true; data: { deliveries: Array<{ orderId: string; status: DeliveryStatus }> } }>(
      "/api/v1/deliveries/active",
      { token }
    );
    return res.data.deliveries ?? [];
  },

  async deliveryAction(
    orderId: string,
    token: string,
    action: "arrive-restaurant" | "pickup" | "deliver",
    coords?: { latitude: number; longitude: number }
  ) {
    return request<{ success: true; data: { orderStatus: OrderStatus } }>(
      `/api/v1/deliveries/${orderId}/${action}`,
      {
        method: "POST",
        token,
        body: coords ? { latitude: coords.latitude, longitude: coords.longitude } : {},
      }
    );
  },

  // Dispatch Surge
  async getZoneSurge(token: string, lat = 12.9716, lng = 77.5946) {
    const qs = new URLSearchParams({ lat: String(lat), lng: String(lng) });
    const res = await request<{ success: true; data: BackendSurgeSnapshot }>(
      `/api/dispatch/surge?${qs.toString()}`,
      { token }
    );
    return res.data;
  },

  // AI Support
  async askSupport(token: string, question: string, orderId?: string) {
    const res = await request<{ success: true } & BackendSupportResponse>(
      "/api/support/ask",
      {
        method: "POST",
        token,
        body: orderId ? { question, orderId } : { question },
        timeoutMs: 30_000,
      }
    );
    return res;
  },

  async listDelayAnalyses(token: string, limit = 20) {
    return request<{
      success: true;
      data: {
        items: Array<{
          id: string;
          orderId: string;
          primaryReason: string;
          delayMinutes: number;
          evidence: string[];
          analyzedAt: string;
        }>;
        pagination: { total: number };
      };
    }>(`/api/support/delays?limit=${limit}`, { token });
  },
};
