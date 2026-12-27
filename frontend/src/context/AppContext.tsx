import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  INITIAL_ACTIVITY,
  INITIAL_MENU_ITEMS,
  INITIAL_OFFERS,
  INITIAL_ORDERS,
  INITIAL_RESTAURANTS,
  INITIAL_RIDERS,
  SAVED_ADDRESSES,
} from "../data/mockData";
import { haversineKm } from "../lib/utils";
import {
  ApiError,
  apiClient,
  type BackendHealth,
  type BackendSurgeSnapshot,
  type BackendUser,
} from "../services/apiClient";
import {
  buildGroundedSupportAnswer,
  type SupportAnswer,
} from "../services/apiAdapter";
import {
  isValidNearBengaluru,
  mapBackendMenu,
  mapBackendOffer,
  mapBackendOrderDetail,
  mapBackendOrderSummary,
  mapBackendRestaurant,
} from "../services/mappers";
import type {
  ActivityEvent,
  CartItem,
  CustomizationOption,
  DeliveryOffer,
  DeliveryStatus,
  MenuItem,
  Order,
  OrderStatus,
  Restaurant,
  Rider,
  RiderStatus,
  ToastMessage,
  UserRole,
} from "../types";

export interface SandboxActorBundle {
  customerId: string;
  customerToken: string;
  restaurantId: string;
  restaurantOwnerId: string;
  restaurantToken: string;
  restaurantMenuItemId: string;
  riderId: string;
  riderProfileId: string;
  riderToken: string;
  riderCapacity: number;
}

export interface AuthSession {
  mode: "USER" | "SANDBOX";
  user?: BackendUser;
  accessToken?: string;
  sandbox?: SandboxActorBundle;
}

interface PlaceOrderPayload {
  addressId: string;
  paymentMethod: "MOCK_UPI" | "MOCK_CARD";
  notes?: string;
}

interface AppContextValue {
  // Connection & Auth
  dataMode: "live" | "mock";
  setDataMode: (mode: "live" | "mock") => void;
  backendHealth: BackendHealth | null;
  checkingHealth: boolean;
  refreshHealth: () => Promise<void>;
  authSession: AuthSession | null;
  connectionModalOpen: boolean;
  setConnectionModalOpen: (open: boolean) => void;
  isSyncing: boolean;
  isLoadingCatalog: boolean;
  isLoadingOrders: boolean;
  liveSurge: BackendSurgeSnapshot | null;
  liveDelayCount: number | null;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerCustomer: (input: { name: string; email: string; password: string; phone?: string }) => Promise<void>;
  startLiveSandbox: () => Promise<void>;
  signOut: () => Promise<void>;
  getTokenForRole: (role: UserRole) => string | null;
  refreshLiveData: () => Promise<void>;
  confirmOrderPaymentWebhook: (orderId: string, amountPaise: number, secret: string) => Promise<string>;
  askSupportLive: (question: string, order: Order | undefined) => Promise<SupportAnswer>;
  applyOrderPatch: (orderId: string, patch: Partial<Order>) => void;

  // Core UI State
  activeRole: UserRole;
  setActiveRole: (role: UserRole) => void;
  selectedAddressId: string;
  setSelectedAddressId: (id: string) => void;
  restaurants: Restaurant[];
  menuItems: MenuItem[];
  orders: Order[];
  riders: Rider[];
  offers: DeliveryOffer[];
  activity: ActivityEvent[];
  cart: CartItem[];
  cartCount: number;
  cartRestaurantId: string | null;
  cartSubtotalPaise: number;
  toasts: ToastMessage[];
  activeRiderId: string;
  activeRestaurantId: string;
  addToCart: (item: MenuItem, restaurant: Restaurant, options?: CustomizationOption[]) => void;
  updateCartQuantity: (menuItemId: string, delta: number) => void;
  removeFromCart: (menuItemId: string) => void;
  clearCart: () => void;
  placeOrder: (payload: PlaceOrderPayload) => Promise<Order | null>;
  transitionOrder: (orderId: string, nextStatus: OrderStatus, actorRole: UserRole, note?: string) => Promise<void>;
  toggleMenuItemAvailability: (itemId: string) => Promise<void>;
  saveMenuItem: (item: Omit<MenuItem, "id"> & { id?: string }) => Promise<void>;
  toggleRiderOnline: (riderId: string) => Promise<void>;
  sendRiderLocationPing: (
    riderId: string,
    coords: { lat: number; lng: number },
    speedMps?: number
  ) => Promise<void>;
  sendRiderHeartbeat: () => Promise<void>;
  acceptOffer: (offerId: string) => Promise<void>;
  rejectOffer: (offerId: string) => Promise<void>;
  advanceDelivery: (orderId: string, next: DeliveryStatus) => Promise<void>;
  notify: (title: string, description?: string, tone?: ToastMessage["tone"]) => void;
  dismissToast: (id: string) => void;
}

const AUTH_STORAGE_KEY = "tomato_live_auth_v1";
const MODE_STORAGE_KEY = "tomato_live_mode_v1";

function loadSavedAuth(): AuthSession | null {
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as AuthSession) : null;
  } catch {
    return null;
  }
}

function loadInitialMode(): "live" | "mock" {
  try {
    const saved = window.localStorage.getItem(MODE_STORAGE_KEY);
    if (saved === "live" || saved === "mock") return saved;
  } catch {
    // ignore storage failures
  }
  return (import.meta.env.VITE_DATA_MODE as string | undefined) === "mock" ? "mock" : "live";
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [dataMode, setDataModeState] = useState<"live" | "mock">(loadInitialMode);
  const [backendHealth, setBackendHealth] = useState<BackendHealth | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [authSession, setAuthSession] = useState<AuthSession | null>(loadSavedAuth);
  const [connectionModalOpen, setConnectionModalOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState<boolean>(
    () => loadInitialMode() === "live"
  );
  const [isLoadingOrders, setIsLoadingOrders] = useState<boolean>(
    () => loadInitialMode() === "live" && Boolean(loadSavedAuth())
  );
  const [liveSurge, setLiveSurge] = useState<BackendSurgeSnapshot | null>(null);
  const [liveDelayCount, setLiveDelayCount] = useState<number | null>(null);

  const [activeRole, setActiveRole] = useState<UserRole>("CUSTOMER");
  const [selectedAddressId, setSelectedAddressId] = useState<string>(SAVED_ADDRESSES[0].id);
  const [restaurants, setRestaurants] = useState<Restaurant[]>(() =>
    loadInitialMode() === "live" ? [] : INITIAL_RESTAURANTS
  );
  const [menuItems, setMenuItems] = useState<MenuItem[]>(() =>
    loadInitialMode() === "live" ? [] : INITIAL_MENU_ITEMS
  );
  const [orders, setOrders] = useState<Order[]>(() =>
    loadInitialMode() === "live" ? [] : INITIAL_ORDERS
  );
  const [riders, setRiders] = useState<Rider[]>(() =>
    loadInitialMode() === "live" ? [] : INITIAL_RIDERS
  );
  const [offers, setOffers] = useState<DeliveryOffer[]>(() =>
    loadInitialMode() === "live" ? [] : INITIAL_OFFERS
  );
  const [activity, setActivity] = useState<ActivityEvent[]>(() =>
    loadInitialMode() === "live" ? [] : INITIAL_ACTIVITY
  );
  const [cart, setCart] = useState<CartItem[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const restaurantsRef = useRef(restaurants);
  restaurantsRef.current = restaurants;
  const ordersRef = useRef(orders);
  ordersRef.current = orders;

  const activeRiderId =
    dataMode === "live" && authSession?.sandbox
      ? authSession.sandbox.riderId
      : dataMode === "live" && authSession?.user?.role === "RIDER"
        ? authSession.user.id
        : "rider-2";

  const activeRestaurantId =
    dataMode === "live" && authSession?.sandbox
      ? authSession.sandbox.restaurantId
      : restaurants[0]?.id ?? "rest-1";

  const setDataMode = useCallback((mode: "live" | "mock") => {
    setDataModeState(mode);
    try {
      window.localStorage.setItem(MODE_STORAGE_KEY, mode);
    } catch {
      // ignore
    }
    if (mode === "mock") {
      setIsLoadingCatalog(false);
      setIsLoadingOrders(false);
      setRestaurants(INITIAL_RESTAURANTS);
      setMenuItems(INITIAL_MENU_ITEMS);
      setOrders(INITIAL_ORDERS);
      setRiders(INITIAL_RIDERS);
      setOffers(INITIAL_OFFERS);
      setActivity(INITIAL_ACTIVITY);
    } else {
      setIsLoadingCatalog(true);
      setIsLoadingOrders(Boolean(authSession));
      setRestaurants([]);
      setMenuItems([]);
      setOrders([]);
      setOffers([]);
    }
  }, [authSession]);

  const persistAuth = useCallback((session: AuthSession | null) => {
    setAuthSession(session);
    try {
      if (session) {
        window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
      } else {
        window.localStorage.removeItem(AUTH_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  }, []);

  const getTokenForRole = useCallback(
    (role: UserRole): string | null => {
      if (!authSession) return null;
      if (authSession.mode === "SANDBOX" && authSession.sandbox) {
        if (role === "CUSTOMER") return authSession.sandbox.customerToken;
        if (role === "RESTAURANT") return authSession.sandbox.restaurantToken;
        if (role === "RIDER") return authSession.sandbox.riderToken;
        // Admin isn't created by /api/eval/actors; fallback to restaurant token for read-only surge
        return authSession.sandbox.restaurantToken;
      }
      if (authSession.mode === "USER" && authSession.accessToken) {
        return authSession.accessToken;
      }
      return null;
    },
    [authSession]
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (title: string, description?: string, tone: ToastMessage["tone"] = "success") => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, description, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    []
  );

  const pushActivity = useCallback(
    (type: ActivityEvent["type"], message: string, orderCode?: string) => {
      setActivity((prev) => [
        {
          id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          type,
          message,
          timestamp: new Date().toISOString(),
          orderCode,
        },
        ...prev.slice(0, 24),
      ]);
    },
    []
  );

  const refreshHealth = useCallback(async () => {
    setCheckingHealth(true);
    try {
      const health = await apiClient.checkHealth();
      setBackendHealth(health);
    } catch {
      setBackendHealth({
        ok: false,
        service: "tomato-live",
        database: "unreachable",
        redis: "unreachable",
        latencyMs: 0,
        checkedAt: new Date().toISOString(),
        baseUrl: import.meta.env.VITE_API_BASE_URL ?? "",
      });
    } finally {
      setCheckingHealth(false);
    }
  }, []);

  const fetchLiveCatalog = useCallback(async () => {
    const restRes = await apiClient.listRestaurants(1, 30);
    const mapped = restRes.data
      .map(mapBackendRestaurant)
      .sort((a, b) => {
        const aNear = isValidNearBengaluru(a.location.lat, a.location.lng) ? 1 : 0;
        const bNear = isValidNearBengaluru(b.location.lat, b.location.lng) ? 1 : 0;
        return bNear - aNear;
      });

    if (mapped.length === 0) return;
    setRestaurants(mapped);

    // Fetch menus for up to 12 restaurants so Discovery & Detail feel instant
    const target = mapped.slice(0, 12);
    const menuResults = await Promise.allSettled(
      target.map((r) => apiClient.getRestaurantMenu(r.id))
    );
    const collected: MenuItem[] = [];
    for (const res of menuResults) {
      if (res.status === "fulfilled") {
        collected.push(...mapBackendMenu(res.value));
      }
    }
    if (collected.length > 0) {
      setMenuItems(collected);
    }
  }, []);

  const fetchLiveOrdersAndOffers = useCallback(async () => {
    const custToken = getTokenForRole("CUSTOMER");
    const restToken = getTokenForRole("RESTAURANT");
    const riderToken = getTokenForRole("RIDER");

    const restaurantMap = new Map(restaurantsRef.current.map((r) => [r.id, r]));
    const collectedOrders = new Map<string, Order>();

    // Fetch orders visible to customer / restaurant / logged-in user
    const primaryToken =
      activeRole === "RESTAURANT"
        ? restToken
        : activeRole === "ADMIN"
          ? authSession?.accessToken ?? restToken
          : custToken ?? restToken;

    if (primaryToken) {
      try {
        const list = await apiClient.listOrders(primaryToken, { limit: 30 });
        const topIds = list.slice(0, 10).map((s) => s.id);
        const detailResults = await Promise.allSettled(
          topIds.map((id) => apiClient.getOrderDetail(id, primaryToken))
        );
        const detailMap = new Map<string, Order>();
        for (const dr of detailResults) {
          if (dr.status === "fulfilled") {
            const ord = mapBackendOrderDetail(
              dr.value,
              restaurantMap.get(dr.value.restaurantId)
            );
            detailMap.set(ord.id, ord);
          }
        }
        for (const s of list) {
          collectedOrders.set(
            s.id,
            detailMap.get(s.id) ??
              mapBackendOrderSummary(s, restaurantMap.get(s.restaurantId))
          );
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401 && authSession?.mode === "USER") {
          persistAuth(null);
        }
      }
    }

    // If sandbox is active, also merge customer orders when in restaurant view so UI stays synced
    if (authSession?.mode === "SANDBOX" && custToken && restToken && activeRole === "RESTAURANT") {
      try {
        const custOrders = await apiClient.listOrders(custToken, { limit: 20 });
        for (const s of custOrders) {
          if (!collectedOrders.has(s.id)) {
            collectedOrders.set(
              s.id,
              mapBackendOrderSummary(s, restaurantMap.get(s.restaurantId))
            );
          }
        }
      } catch {
        // ignore
      }
    }

    if (collectedOrders.size > 0 || primaryToken) {
      const merged = Array.from(collectedOrders.values()).sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      setOrders(merged);
    }

    // Fetch live rider offers & real active delivery statuses
    const targetRiderId =
      authSession?.sandbox?.riderId ??
      (authSession?.user?.role === "RIDER" ? authSession.user.id : null);
    if (riderToken && targetRiderId) {
      try {
        const [rawOffers, activeDeliveries] = await Promise.all([
          apiClient.getRiderOffers(targetRiderId, riderToken).catch(() => []),
          apiClient.listActiveDeliveries(riderToken).catch(() => []),
        ]);

        // Overlay real backend delivery.status onto collectedOrders so ARRIVED_AT_RESTAURANT / PICKED_UP are preserved!
        if (activeDeliveries.length > 0) {
          const deliveryMap = new Map(activeDeliveries.map((d) => [d.orderId, d.status]));
          setOrders((prev) =>
            prev.map((ord) => {
              const realStatus = deliveryMap.get(ord.id);
              return realStatus ? { ...ord, deliveryStatus: realStatus } : ord;
            })
          );
          for (const [ordId, ord] of collectedOrders.entries()) {
            const realStatus = deliveryMap.get(ordId);
            if (realStatus) {
              collectedOrders.set(ordId, { ...ord, deliveryStatus: realStatus });
            }
          }
        }

        const mappedOffers = rawOffers.map((o) =>
          mapBackendOffer(o, targetRiderId, collectedOrders.get(o.order_id))
        );
        setOffers(mappedOffers);
      } catch {
        // ignore offer fetch errors for non-online riders
      }

      // Update sandbox rider entry so Rider Home & Admin Ops reflect real actor
      setRiders((prev) => {
        const exists = prev.some((r) => r.id === targetRiderId);
        if (exists) return prev;
        return [
          {
            id: targetRiderId,
            name: authSession?.user?.name ?? "Live Sandbox Rider",
            phone: authSession?.user?.phone ?? "+91 90000 00001",
            vehicleModel: "Live EV Scooter",
            vehicleReg: "KA-01-TL-LIVE",
            rating: 4.9,
            status: "AVAILABLE",
            capacity: authSession?.sandbox?.riderCapacity ?? 2,
            activeOrderIds: [],
            location: { lat: 12.972, lng: 77.595 },
            heading: 0,
            todayDeliveries: 0,
            todayEarningsPaise: 0,
            onlineSince: new Date().toISOString(),
            avatarInitials: "LR",
          },
          ...prev,
        ];
      });
    }

    // Fetch live zone surge if we have any token
    const surgeToken = primaryToken ?? riderToken;
    if (surgeToken) {
      try {
        const surge = await apiClient.getZoneSurge(surgeToken, 12.9716, 77.5946);
        setLiveSurge(surge);
      } catch {
        // ignore
      }
    }

    // Admin delay intelligence
    if (authSession?.mode === "USER" && authSession.user?.role === "ADMIN" && authSession.accessToken) {
      try {
        const delays = await apiClient.listDelayAnalyses(authSession.accessToken, 20);
        setLiveDelayCount(delays.data.pagination.total);
      } catch {
        // ignore
      }
    }
  }, [activeRole, authSession, getTokenForRole, persistAuth]);

  const refreshLiveData = useCallback(async () => {
    if (dataMode !== "live") return;
    setIsSyncing(true);
    setIsLoadingCatalog(restaurantsRef.current.length === 0);
    setIsLoadingOrders(Boolean(authSession) && ordersRef.current.length === 0);
    try {
      await Promise.all([
        refreshHealth(),
        fetchLiveCatalog().finally(() => setIsLoadingCatalog(false)),
      ]);
      await fetchLiveOrdersAndOffers();
    } catch (err) {
      notify(
        "Backend sync warning",
        err instanceof Error ? err.message : "Could not reach Railway backend.",
        "warning"
      );
    } finally {
      setIsSyncing(false);
      setIsLoadingCatalog(false);
      setIsLoadingOrders(false);
    }
  }, [dataMode, authSession, refreshHealth, fetchLiveCatalog, fetchLiveOrdersAndOffers, notify]);

  // Initial load on mount / mode change
  useEffect(() => {
    if (dataMode !== "live") return;
    void refreshLiveData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataMode]);

  // Re-fetch role-scoped orders & offers whenever role or auth changes
  useEffect(() => {
    if (dataMode !== "live" || !authSession) return;
    let active = true;
    if (ordersRef.current.length === 0) setIsLoadingOrders(true);
    void fetchLiveOrdersAndOffers().finally(() => {
      if (active) setIsLoadingOrders(false);
    });
    return () => {
      active = false;
    };
  }, [dataMode, authSession, activeRole, fetchLiveOrdersAndOffers]);

  // Clear stale seed orders/offers when switching into live mode without auth
  useEffect(() => {
    if (dataMode === "live" && !authSession) {
      setOrders([]);
      setOffers([]);
      setActivity([]);
    }
  }, [dataMode, authSession]);

  // Live rider 5s heartbeat + location ping when in live mode with rider token
  useEffect(() => {
    if (dataMode !== "live") return;
    const riderToken = getTokenForRole("RIDER");
    const targetRiderId =
      authSession?.sandbox?.riderId ??
      (authSession?.user?.role === "RIDER" ? authSession.user.id : null);
    if (!riderToken || !targetRiderId) return;

    const timer = window.setInterval(() => {
      const currentRider = riders.find((r) => r.id === targetRiderId);
      if (currentRider?.status === "OFFLINE") return;
      void apiClient
        .postRiderLocation(targetRiderId, riderToken, {
          latitude: currentRider?.location.lat ?? 12.9718,
          longitude: currentRider?.location.lng ?? 77.5948,
          speedMps: 6.5,
        })
        .catch(() => {
          // ignore if rider toggled offline
        });
      void apiClient.getRiderOffers(targetRiderId, riderToken).then((rawOffers) => {
        setOffers(
          rawOffers.map((o) =>
            mapBackendOffer(
              o,
              targetRiderId,
              ordersRef.current.find((ord) => ord.id === o.order_id)
            )
          )
        );
      }).catch(() => {});
    }, 5000);

    return () => window.clearInterval(timer);
  }, [dataMode, authSession, getTokenForRole, riders]);

  // Offline Mock mode simulated GPS ping loop
  useEffect(() => {
    if (dataMode !== "mock") return;
    const timer = window.setInterval(() => {
      setOrders((prevOrders) =>
        prevOrders.map((order) => {
          if (order.status !== "OUT_FOR_DELIVERY" || !order.riderLocation) return order;
          const dist = haversineKm(order.riderLocation, order.deliveryLocation);
          if (dist < 0.08) return order;
          const step = 0.075;
          const nextLoc = {
            lat: order.riderLocation.lat + (order.deliveryLocation.lat - order.riderLocation.lat) * step,
            lng: order.riderLocation.lng + (order.deliveryLocation.lng - order.riderLocation.lng) * step,
          };
          const remKm = Math.max(0.1, Number(haversineKm(nextLoc, order.deliveryLocation).toFixed(2)));
          return {
            ...order,
            riderLocation: nextLoc,
            riderTrail: [...order.riderTrail.slice(-20), nextLoc],
            distanceRemainingKm: remKm,
            etaMinutes: Math.max(1, Math.ceil((remKm / 20) * 60 + 2)),
            updatedAt: new Date().toISOString(),
          };
        })
      );

      setRiders((prevRiders) =>
        prevRiders.map((rider) => {
          if (rider.status === "OFFLINE") return rider;
          return {
            ...rider,
            location: {
              lat: rider.location.lat + (Math.random() - 0.5) * 0.0005,
              lng: rider.location.lng + (Math.random() - 0.5) * 0.0005,
            },
          };
        })
      );
    }, 3500);

    return () => window.clearInterval(timer);
  }, [dataMode]);

  // Auth Actions
  const loginWithEmail = useCallback(
    async (email: string, password: string) => {
      const res = await apiClient.login({ email, password });
      persistAuth({ mode: "USER", user: res.user, accessToken: res.accessToken });
      setDataModeState("live");
      setActiveRole(res.user.role);
      pushActivity("ORDER", `Signed in as ${res.user.name} (${res.user.role})`);
      notify(`Welcome back, ${res.user.name}!`, `Signed in to Railway as ${res.user.role}.`, "success");
    },
    [persistAuth, pushActivity, notify]
  );

  const registerCustomer = useCallback(
    async (input: { name: string; email: string; password: string; phone?: string }) => {
      const res = await apiClient.register(input);
      persistAuth({ mode: "USER", user: res.user, accessToken: res.accessToken });
      setDataModeState("live");
      setActiveRole("CUSTOMER");
      notify(`Account created!`, `Signed in as ${res.user.name}.`, "success");
    },
    [persistAuth, notify]
  );

  const startLiveSandbox = useCallback(async () => {
    const res = await apiClient.provisionEvalActors({
      riders: 1,
      restaurants: 1,
      customers: 1,
      near: { lat: 12.9716, lng: 77.5946 },
      rider_capacity: 2,
    });
    const r = res.riders[0];
    const rest = res.restaurants[0];
    const cust = res.customers[0];

    const session: AuthSession = {
      mode: "SANDBOX",
      sandbox: {
        customerId: cust.id,
        customerToken: cust.token,
        restaurantId: rest.id,
        restaurantOwnerId: rest.owner_id,
        restaurantToken: rest.token,
        restaurantMenuItemId: rest.menu_item_id,
        riderId: r.id,
        riderProfileId: r.profile_id,
        riderToken: r.token,
        riderCapacity: r.capacity,
      },
    };
    persistAuth(session);
    setDataModeState("live");
    await fetchLiveCatalog();
    pushActivity("DISPATCH", "Provisioned live Customer, Kitchen & Rider actors on Railway");
    notify(
      "Live Sandbox Ready!",
      "Real Customer, Kitchen & Rider JWTs created on Railway.",
      "success"
    );
  }, [persistAuth, fetchLiveCatalog, pushActivity, notify]);

  const signOut = useCallback(async () => {
    const token = authSession?.accessToken;
    try {
      if (token) await apiClient.logout(token);
    } catch {
      // ignore
    }
    persistAuth(null);
    setOrders([]);
    setOffers([]);
    notify("Signed out", "Session cleared.", "info");
  }, [authSession, persistAuth, notify]);

  const addToCart = useCallback(
    (item: MenuItem, restaurant: Restaurant, options: CustomizationOption[] = []) => {
      setCart((prev) => {
        if (prev.length > 0 && prev[0].restaurantId !== restaurant.id) {
          notify(
            "Cart updated for new restaurant",
            `Replaced items from ${prev[0].restaurantName} with ${restaurant.name}.`,
            "info"
          );
          return [
            {
              menuItem: item,
              restaurantId: restaurant.id,
              restaurantName: restaurant.name,
              quantity: 1,
              selectedOptions: options,
            },
          ];
        }
        const existingIdx = prev.findIndex((c) => c.menuItem.id === item.id);
        if (existingIdx !== -1) {
          const updated = [...prev];
          updated[existingIdx] = {
            ...updated[existingIdx],
            quantity: updated[existingIdx].quantity + 1,
            selectedOptions: options.length > 0 ? options : updated[existingIdx].selectedOptions,
          };
          return updated;
        }
        return [
          ...prev,
          {
            menuItem: item,
            restaurantId: restaurant.id,
            restaurantName: restaurant.name,
            quantity: 1,
            selectedOptions: options,
          },
        ];
      });
      notify(`Added ${item.name}`, restaurant.name, "success");
    },
    [notify]
  );

  const updateCartQuantity = useCallback((menuItemId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) =>
          c.menuItem.id === menuItemId ? { ...c, quantity: c.quantity + delta } : c
        )
        .filter((c) => c.quantity > 0)
    );
  }, []);

  const removeFromCart = useCallback((menuItemId: string) => {
    setCart((prev) => prev.filter((c) => c.menuItem.id !== menuItemId));
  }, []);

  const clearCart = useCallback(() => setCart([]), []);

  const cartCount = useMemo(() => cart.reduce((acc, c) => acc + c.quantity, 0), [cart]);
  const cartRestaurantId = cart[0]?.restaurantId ?? null;
  const cartSubtotalPaise = useMemo(
    () =>
      cart.reduce((acc, c) => {
        const opts = c.selectedOptions.reduce((s, o) => s + o.pricePaise, 0);
        return acc + (c.menuItem.pricePaise + opts) * c.quantity;
      }, 0),
    [cart]
  );

  const placeOrder = useCallback(
    async (payload: PlaceOrderPayload): Promise<Order | null> => {
      if (cart.length === 0) return null;
      const restaurant = restaurants.find((r) => r.id === cart[0].restaurantId);
      const addr = SAVED_ADDRESSES.find((a) => a.id === payload.addressId) ?? SAVED_ADDRESSES[0];

      if (dataMode === "live") {
        const token = getTokenForRole("CUSTOMER");
        if (!token) {
          setConnectionModalOpen(true);
          notify("Sign in required", "Connect or start a Live Sandbox to place real orders.", "warning");
          return null;
        }
        try {
          const idemKey = `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
          const created = await apiClient.createOrder(token, idemKey, {
            restaurantId: cart[0].restaurantId,
            items: cart.map((c) => ({ menuItemId: c.menuItem.id, quantity: c.quantity })),
            deliveryAddress: addr.address,
            deliveryLatitude: addr.location.lat,
            deliveryLongitude: addr.location.lng,
            notes: payload.notes,
          });
          // Attempt payment initiation (optional — non-blocking if provider config varies)
          try {
            await apiClient.initiatePayment(token, created.id, payload.paymentMethod);
          } catch {
            // Order is created; webhook confirmation unlocks CONFIRMED
          }
          const detail = await apiClient.getOrderDetail(created.id, token);
          const mapped = mapBackendOrderDetail(detail, restaurant);
          setOrders((prev) => [mapped, ...prev.filter((o) => o.id !== mapped.id)]);
          setCart([]);
          pushActivity("ORDER", `Live order ${mapped.code} created (PLACED) on Railway`, mapped.code);
          notify(
            `Order ${mapped.code} placed!`,
            "Created on Railway with Idempotency-Key. Awaiting payment webhook confirmation.",
            "success"
          );
          return mapped;
        } catch (err) {
          notify(
            "Could not place live order",
            err instanceof Error ? err.message : "Backend rejected order",
            "error"
          );
          return null;
        }
      }

      // Offline Mock Mode
      const restFallback = restaurant ?? INITIAL_RESTAURANTS[0];
      const deliveryFee = restFallback.deliveryFeePaise;
      const tax = Math.round(cartSubtotalPaise * 0.05);
      const discount = cartSubtotalPaise >= 50000 ? 12000 : 0;
      const total = Math.max(0, cartSubtotalPaise + deliveryFee + tax - discount);
      const code = `TL-${Math.floor(8510 + Math.random() * 480)}`;
      const nowIso = new Date().toISOString();
      const confirmedIso = new Date(Date.now() + 1500).toISOString();

      const newOrder: Order = {
        id: `ord-${Date.now()}`,
        code,
        customerId: "cust-1",
        customerName: "Ananya Rao",
        restaurantId: restFallback.id,
        restaurantName: restFallback.name,
        restaurantLocation: restFallback.location,
        restaurantAddress: restFallback.address,
        riderId: null,
        deliveryAddress: addr.address,
        deliveryLocation: addr.location,
        items: cart.map((c) => {
          const opts = c.selectedOptions.reduce((s, o) => s + o.pricePaise, 0);
          const unit = c.menuItem.pricePaise + opts;
          return {
            menuItemId: c.menuItem.id,
            itemName: c.menuItem.name,
            quantity: c.quantity,
            unitPricePaise: unit,
            subtotalPaise: unit * c.quantity,
          };
        }),
        subtotalPaise: cartSubtotalPaise,
        deliveryFeePaise: deliveryFee,
        taxPaise: tax,
        discountPaise: discount,
        totalAmountPaise: total,
        status: "CONFIRMED",
        deliveryStatus: null,
        paymentStatus: "SUCCEEDED",
        paymentMethod: payload.paymentMethod,
        etaMinutes: restFallback.deliveryMinutes,
        distanceRemainingKm: Number(haversineKm(restFallback.location, addr.location).toFixed(2)),
        riderLocation: null,
        riderTrail: [],
        createdAt: nowIso,
        updatedAt: confirmedIso,
        delayReason: "NONE",
        delayMinutes: 0,
        notes: payload.notes,
        timeline: [
          { status: "PLACED", timestamp: nowIso, note: "Order placed (Idempotency-Key verified)", actorRole: "CUSTOMER" },
          { status: "CONFIRMED", timestamp: confirmedIso, note: "Payment verified via signed webhook", actorRole: "SYSTEM" },
        ],
      };

      setOrders((prev) => [newOrder, ...prev]);
      setCart([]);
      pushActivity("ORDER", `New order ${code} confirmed at ${restFallback.name}`, code);
      notify(`Order ${code} confirmed!`, "Payment verified · tracking is now live.", "success");
      return newOrder;
    },
    [cart, restaurants, cartSubtotalPaise, dataMode, getTokenForRole, pushActivity, notify]
  );

  const confirmOrderPaymentWebhook = useCallback(
    async (orderId: string, amountPaise: number, secret: string): Promise<string> => {
      const eventId = `evt_ui_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const res = await apiClient.sendSignedPaymentWebhook(secret, {
        id: eventId,
        type: "payment.succeeded",
        data: { order_id: orderId, amount: amountPaise },
      });
      await fetchLiveOrdersAndOffers();
      pushActivity("PAYMENT", `Signed webhook ${res.status} for order ${orderId.slice(0, 6)}`);
      notify(
        `Webhook ${res.status}`,
        `Order status is now ${res.order_status ?? "CONFIRMED"}.`,
        "success"
      );
      return res.order_status ?? "CONFIRMED";
    },
    [fetchLiveOrdersAndOffers, pushActivity, notify]
  );

  const transitionOrder = useCallback(
    async (orderId: string, nextStatus: OrderStatus, actorRole: UserRole, note?: string) => {
      if (dataMode === "live") {
        const token = getTokenForRole(actorRole);
        if (!token) {
          setConnectionModalOpen(true);
          notify("Sign in required", `Authenticate as ${actorRole} to update live orders.`, "warning");
          return;
        }
        try {
          if (nextStatus === "CANCELLED") {
            await apiClient.cancelOrder(orderId, token, note);
          } else {
            await apiClient.updateOrderStatusCompat(orderId, token, nextStatus, note);
          }
          await fetchLiveOrdersAndOffers();
          pushActivity("ORDER", `Order ${orderId.slice(0, 6)} → ${nextStatus}`, orderId.slice(0, 6));
          notify("Order updated live", `Status is now ${nextStatus.replace(/_/g, " ")}.`, "success");
        } catch (err) {
          notify(
            "Transition rejected",
            err instanceof Error ? err.message : "Illegal state transition",
            "error"
          );
        }
        return;
      }

      const nowIso = new Date().toISOString();
      let orderCode = "";
      let spawnedOffer: DeliveryOffer | null = null;

      setOrders((prev) =>
        prev.map((o) => {
          if (o.id !== orderId) return o;
          orderCode = o.code;
          if (nextStatus === "READY_FOR_PICKUP" && !o.riderId) {
            const avail = riders.find((r) => r.status === "AVAILABLE") ?? riders[0];
            spawnedOffer = {
              id: `offer-${Date.now()}`,
              orderId: o.id,
              orderCode: o.code,
              riderId: avail.id,
              restaurantName: o.restaurantName,
              restaurantAddress: o.restaurantAddress,
              restaurantLocation: o.restaurantLocation,
              customerAddress: o.deliveryAddress,
              customerLocation: o.deliveryLocation,
              distanceKm: Number(haversineKm(o.restaurantLocation, o.deliveryLocation).toFixed(1)),
              itemCount: o.items.reduce((s, i) => s + i.quantity, 0),
              payoutPaise: 8500,
              status: "PENDING",
              expiresAt: new Date(Date.now() + 30_000).toISOString(),
              createdAt: nowIso,
            };
          }
          return {
            ...o,
            status: nextStatus,
            updatedAt: nowIso,
            timeline: [
              ...o.timeline,
              {
                status: nextStatus,
                timestamp: nowIso,
                note: note ?? `Status updated to ${nextStatus.replace(/_/g, " ")}`,
                actorRole,
              },
            ],
          };
        })
      );

      if (spawnedOffer) {
        setOffers((prev) => [spawnedOffer!, ...prev]);
        pushActivity("DISPATCH", `Async queue offered ${orderCode} to nearby rider`, orderCode);
      } else {
        pushActivity("ORDER", `${orderCode} transitioned to ${nextStatus.replace(/_/g, " ")}`, orderCode);
      }
      notify("Order updated", `${orderCode} is now ${nextStatus.replace(/_/g, " ")}`, "success");
    },
    [dataMode, getTokenForRole, fetchLiveOrdersAndOffers, riders, pushActivity, notify]
  );

  const toggleMenuItemAvailability = useCallback(
    async (itemId: string) => {
      const target = menuItems.find((m) => m.id === itemId);
      if (!target) return;
      if (dataMode === "live") {
        const token = getTokenForRole("RESTAURANT");
        if (!token) {
          setConnectionModalOpen(true);
          notify("Kitchen auth required", "Sign in as restaurant owner to update live menu.", "warning");
          return;
        }
        try {
          await apiClient.updateMenuItem(target.restaurantId, itemId, token, {
            isAvailable: !target.isAvailable,
          });
          setMenuItems((prev) =>
            prev.map((m) => (m.id === itemId ? { ...m, isAvailable: !m.isAvailable } : m))
          );
          notify("Menu updated live", `${target.name} availability saved.`, "success");
        } catch (err) {
          notify("Update failed", err instanceof Error ? err.message : "Could not update item", "error");
        }
        return;
      }
      setMenuItems((prev) =>
        prev.map((m) => (m.id === itemId ? { ...m, isAvailable: !m.isAvailable } : m))
      );
      notify("Menu availability updated", undefined, "info");
    },
    [menuItems, dataMode, getTokenForRole, notify]
  );

  const saveMenuItem = useCallback(
    async (item: Omit<MenuItem, "id"> & { id?: string }) => {
      if (dataMode === "live") {
        const token = getTokenForRole("RESTAURANT");
        if (!token) {
          setConnectionModalOpen(true);
          notify("Kitchen auth required", "Sign in as restaurant owner to save dishes.", "warning");
          return;
        }
        try {
          if (item.id) {
            await apiClient.updateMenuItem(item.restaurantId, item.id, token, {
              name: item.name,
              description: item.description,
              pricePaise: item.pricePaise,
              isAvailable: item.isAvailable,
            });
          } else {
            const cat = await apiClient.createMenuCategory(item.restaurantId, token, {
              name: item.category,
            });
            await apiClient.createMenuItem(item.restaurantId, token, {
              categoryId: cat.category.id,
              name: item.name,
              description: item.description,
              pricePaise: item.pricePaise,
              isAvailable: item.isAvailable,
            });
          }
          await fetchLiveCatalog();
          notify("Dish saved on Railway", item.name, "success");
        } catch (err) {
          notify("Menu save failed", err instanceof Error ? err.message : "Forbidden", "error");
        }
        return;
      }

      if (item.id) {
        setMenuItems((prev) => prev.map((m) => (m.id === item.id ? { ...item, id: item.id! } : m)));
        notify("Dish updated", item.name, "success");
      } else {
        const created: MenuItem = { ...item, id: `item-${Date.now()}` };
        setMenuItems((prev) => [created, ...prev]);
        notify("Dish added to menu", item.name, "success");
      }
    },
    [dataMode, getTokenForRole, fetchLiveCatalog, notify]
  );

  const toggleRiderOnline = useCallback(
    async (riderId: string) => {
      const target = riders.find((r) => r.id === riderId);
      if (!target) return;
      if (target.status === "ON_DELIVERY") {
        notify("Finish active delivery first", "Cannot go offline while delivering.", "warning");
        return;
      }
      const next: RiderStatus = target.status === "OFFLINE" ? "AVAILABLE" : "OFFLINE";

      if (dataMode === "live") {
        const token = getTokenForRole("RIDER");
        if (!token) {
          setConnectionModalOpen(true);
          notify("Rider auth required", "Connect as a rider to update availability.", "warning");
          return;
        }
        try {
          await apiClient.setRiderAvailability(token, next === "AVAILABLE" ? "AVAILABLE" : "OFFLINE");
          setRiders((prev) => prev.map((r) => (r.id === riderId ? { ...r, status: next } : r)));
          notify(next === "AVAILABLE" ? "Online on Railway" : "Offline on Railway", "Availability updated.", "info");
        } catch (err) {
          notify("Could not update availability", err instanceof Error ? err.message : "Error", "error");
        }
        return;
      }

      setRiders((prev) => prev.map((r) => (r.id === riderId ? { ...r, status: next } : r)));
      notify(
        next === "AVAILABLE" ? "You're now online" : "You're now offline",
        next === "AVAILABLE" ? "Heartbeats active · ready for dispatch offers." : "No new offers will be sent.",
        "info"
      );
    },
    [riders, dataMode, getTokenForRole, notify]
  );

  const sendRiderLocationPing = useCallback(
    async (
      riderId: string,
      coords: { lat: number; lng: number },
      speedMps = 7.5
    ) => {
      const nowIso = new Date().toISOString();

      // Update local rider & active order location immediately for smooth UX
      setRiders((prev) =>
        prev.map((r) => (r.id === riderId ? { ...r, location: coords } : r))
      );
      setOrders((prev) =>
        prev.map((o) => {
          if (o.riderId !== riderId || o.status === "DELIVERED") return o;
          const target =
            o.deliveryStatus === "PICKED_UP" || o.status === "OUT_FOR_DELIVERY"
              ? o.deliveryLocation
              : o.restaurantLocation;
          const remKm = Math.max(0.05, Number(haversineKm(coords, target).toFixed(2)));
          const etaMinutes = Math.max(1, Math.ceil((remKm / 22) * 60 + 1));
          return {
            ...o,
            riderLocation: coords,
            riderTrail: [...o.riderTrail.slice(-24), coords],
            distanceRemainingKm: remKm,
            etaMinutes,
            updatedAt: nowIso,
          };
        })
      );

      if (dataMode === "live") {
        const token = getTokenForRole("RIDER");
        if (!token) {
          setConnectionModalOpen(true);
          notify("Rider auth required", "Connect as a rider to send live GPS pings.", "warning");
          return;
        }
        try {
          await apiClient.postRiderLocation(riderId, token, {
            latitude: coords.lat,
            longitude: coords.lng,
            speedMps,
          });
        } catch (err) {
          notify(
            "GPS ping failed",
            err instanceof Error ? err.message : "Could not send location",
            "error"
          );
        }
      }
    },
    [dataMode, getTokenForRole, notify]
  );

  const sendRiderHeartbeat = useCallback(async () => {
    if (dataMode !== "live") {
      notify("Heartbeat sent", "Mock rider presence refreshed for 60s.", "success");
      return;
    }
    const token = getTokenForRole("RIDER");
    if (!token) {
      setConnectionModalOpen(true);
      return;
    }
    try {
      await apiClient.postRiderHeartbeat(token);
      notify("Heartbeat received", "Rider stays online for the next 60s.", "success");
    } catch (err) {
      notify("Heartbeat failed", err instanceof Error ? err.message : "Error", "error");
    }
  }, [dataMode, getTokenForRole, notify]);

  const acceptOffer = useCallback(
    async (offerId: string) => {
      const offer = offers.find((o) => o.id === offerId);
      if (!offer || offer.status !== "PENDING") return;

      if (dataMode === "live") {
        const token = getTokenForRole("RIDER");
        if (!token) {
          setConnectionModalOpen(true);
          return;
        }
        try {
          await apiClient.acceptRiderOffer(offer.riderId, offer.id, token);
          await fetchLiveOrdersAndOffers();
          pushActivity("DISPATCH", `Accepted live offer for ${offer.orderCode}`, offer.orderCode);
          notify("Offer accepted live!", `Head to restaurant for ${offer.orderCode}.`, "success");
        } catch (err) {
          notify("Offer accept failed", err instanceof Error ? err.message : "Offer may have expired", "error");
        }
        return;
      }

      const rider = riders.find((r) => r.id === offer.riderId);
      const nowIso = new Date().toISOString();
      setOffers((prev) => prev.map((o) => (o.id === offerId ? { ...o, status: "ACCEPTED" } : o)));
      setRiders((prev) =>
        prev.map((r) =>
          r.id === offer.riderId
            ? {
                ...r,
                status: "ON_DELIVERY",
                activeOrderIds: Array.from(new Set([...r.activeOrderIds, offer.orderId])),
              }
            : r
        )
      );
      setOrders((prev) =>
        prev.map((ord) =>
          ord.id === offer.orderId
            ? {
                ...ord,
                riderId: offer.riderId,
                deliveryStatus: "ASSIGNED",
                riderLocation: rider?.location ?? ord.restaurantLocation,
                riderTrail: [rider?.location ?? ord.restaurantLocation],
                updatedAt: nowIso,
                timeline: [
                  ...ord.timeline,
                  {
                    status: ord.status,
                    timestamp: nowIso,
                    note: `Accepted by ${rider?.name ?? "rider"} (lock + CAS verified)`,
                    actorRole: "RIDER",
                  },
                ],
              }
            : ord
        )
      );
      pushActivity("DISPATCH", `${rider?.name ?? "Rider"} accepted ${offer.orderCode}`, offer.orderCode);
      notify("Offer accepted!", `Head to ${offer.restaurantName} for ${offer.orderCode}.`, "success");
    },
    [offers, riders, dataMode, getTokenForRole, fetchLiveOrdersAndOffers, pushActivity, notify]
  );

  const rejectOffer = useCallback(
    async (offerId: string) => {
      const offer = offers.find((o) => o.id === offerId);
      if (!offer) return;
      if (dataMode === "live") {
        const token = getTokenForRole("RIDER");
        if (!token) return;
        try {
          await apiClient.rejectOffer(offerId, token);
          setOffers((prev) => prev.filter((o) => o.id !== offerId));
          notify("Offer declined", "Order re-queued on Railway.", "info");
        } catch (err) {
          notify("Decline failed", err instanceof Error ? err.message : "Error", "error");
        }
        return;
      }
      setOffers((prev) => prev.map((o) => (o.id === offerId ? { ...o, status: "REJECTED" } : o)));
      pushActivity("DISPATCH", `Offer for ${offer.orderCode} rejected → redispatch queued`, offer.orderCode);
      notify("Offer declined", "Order re-queued for the next nearest rider.", "info");
    },
    [offers, dataMode, getTokenForRole, pushActivity, notify]
  );

  const advanceDelivery = useCallback(
    async (orderId: string, next: DeliveryStatus) => {
      const targetOrder = orders.find((o) => o.id === orderId);
      if (!targetOrder) return;

      if (dataMode === "live") {
        const token = getTokenForRole("RIDER");
        if (!token) {
          setConnectionModalOpen(true);
          return;
        }
        const action =
          next === "ARRIVED_AT_RESTAURANT"
            ? "arrive-restaurant"
            : next === "PICKED_UP"
              ? "pickup"
              : "deliver";
        try {
          const coords =
            next === "DELIVERED"
              ? { latitude: targetOrder.deliveryLocation.lat, longitude: targetOrder.deliveryLocation.lng }
              : { latitude: targetOrder.restaurantLocation.lat, longitude: targetOrder.restaurantLocation.lng };
          const res = await apiClient.deliveryAction(orderId, token, action, coords);
          // Immediately reflect the real transitioned orderStatus + deliveryStatus
          setOrders((prev) =>
            prev.map((o) =>
              o.id === orderId
                ? {
                    ...o,
                    status: res.data?.orderStatus ?? o.status,
                    deliveryStatus: next,
                    updatedAt: new Date().toISOString(),
                  }
                : o
            )
          );
          await fetchLiveOrdersAndOffers();
          notify("Delivery updated live!", `${targetOrder.code} · ${next.replace(/_/g, " ")}`, "success");
        } catch (err) {
          notify("Delivery update failed", err instanceof Error ? err.message : "Error", "error");
        }
        return;
      }

      const nowIso = new Date().toISOString();
      setOrders((prev) =>
        prev.map((o) => {
          if (o.id !== orderId) return o;
          if (next === "ARRIVED_AT_RESTAURANT") {
            return {
              ...o,
              deliveryStatus: next,
              riderLocation: o.restaurantLocation,
              riderTrail: [...o.riderTrail, o.restaurantLocation],
              updatedAt: nowIso,
            };
          }
          if (next === "PICKED_UP") {
            return {
              ...o,
              status: "OUT_FOR_DELIVERY",
              deliveryStatus: next,
              updatedAt: nowIso,
              timeline: [
                ...o.timeline,
                { status: "OUT_FOR_DELIVERY", timestamp: nowIso, note: "Order picked up from restaurant", actorRole: "RIDER" },
              ],
            };
          }
          if (next === "DELIVERED") {
            return {
              ...o,
              status: "DELIVERED",
              deliveryStatus: next,
              riderLocation: o.deliveryLocation,
              riderTrail: [...o.riderTrail, o.deliveryLocation],
              etaMinutes: 0,
              distanceRemainingKm: 0,
              updatedAt: nowIso,
              timeline: [
                ...o.timeline,
                { status: "DELIVERED", timestamp: nowIso, note: "Delivered to customer door", actorRole: "RIDER" },
              ],
            };
          }
          return o;
        })
      );

      if (next === "DELIVERED" && targetOrder.riderId) {
        setRiders((prev) =>
          prev.map((r) => {
            if (r.id !== targetOrder.riderId) return r;
            const remaining = r.activeOrderIds.filter((id) => id !== orderId);
            return {
              ...r,
              activeOrderIds: remaining,
              status: remaining.length === 0 ? "AVAILABLE" : "ON_DELIVERY",
              todayDeliveries: r.todayDeliveries + 1,
              todayEarningsPaise: r.todayEarningsPaise + 8500,
            };
          })
        );
      }
      pushActivity("DELIVERY", `${targetOrder.code} delivery marked ${next.replace(/_/g, " ")}`, targetOrder.code);
      notify(next === "DELIVERED" ? "Delivery completed!" : "Status updated", `${targetOrder.code} · ${next.replace(/_/g, " ")}`, "success");
    },
    [orders, dataMode, getTokenForRole, fetchLiveOrdersAndOffers, pushActivity, notify]
  );

  const askSupportLive = useCallback(
    async (question: string, order: Order | undefined): Promise<SupportAnswer> => {
      if (dataMode === "live") {
        const token = getTokenForRole("CUSTOMER");
        if (!token) {
          throw new Error("Sign in as a Customer (or start Live Sandbox) to query the live AI support agent.");
        }
        const res = await apiClient.askSupport(token, question, order?.id);
        return {
          answer: res.answer,
          grounded: res.grounded,
          toolsCalled: res.meta?.toolsCalled ?? [],
          sources: res.sources ?? [],
        };
      }
      return buildGroundedSupportAnswer(question, order);
    },
    [dataMode, getTokenForRole]
  );

  const applyOrderPatch = useCallback((orderId: string, patch: Partial<Order>) => {
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, ...patch } : o))
    );
  }, []);

  const value: AppContextValue = {
    dataMode,
    setDataMode,
    backendHealth,
    checkingHealth,
    refreshHealth,
    authSession,
    connectionModalOpen,
    setConnectionModalOpen,
    isSyncing,
    isLoadingCatalog,
    isLoadingOrders,
    liveSurge,
    liveDelayCount,
    loginWithEmail,
    registerCustomer,
    startLiveSandbox,
    signOut,
    getTokenForRole,
    refreshLiveData,
    confirmOrderPaymentWebhook,
    askSupportLive,
    applyOrderPatch,
    activeRole,
    setActiveRole,
    selectedAddressId,
    setSelectedAddressId,
    restaurants,
    menuItems,
    orders,
    riders,
    offers,
    activity,
    cart,
    cartCount,
    cartRestaurantId,
    cartSubtotalPaise,
    toasts,
    activeRiderId,
    activeRestaurantId,
    addToCart,
    updateCartQuantity,
    removeFromCart,
    clearCart,
    placeOrder,
    transitionOrder,
    toggleMenuItemAvailability,
    saveMenuItem,
    toggleRiderOnline,
    sendRiderLocationPing,
    sendRiderHeartbeat,
    acceptOffer,
    rejectOffer,
    advanceDelivery,
    notify,
    dismissToast,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}
