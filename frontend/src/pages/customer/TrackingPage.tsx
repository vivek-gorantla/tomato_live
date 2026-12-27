import React, { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  Bike,
  Bot,
  Clock,
  KeyRound,
  MapPin,
  Navigation,
  Phone,
  Radio,
  Send,
  Sparkles,
  Star,
  Store,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { apiClient, type BackendTrackingSnapshot } from "../../services/apiClient";
import { formatINR } from "../../lib/utils";
import { fetchStreetRoute } from "../../lib/routing";
import type { LatLng } from "../../types";
import { DeliveryMap, type MapMarkerSpec, type MapRouteSpec } from "../../components/maps/DeliveryMap";
import { OrderStatusBadge, OrderTimeline, PriceBreakdown } from "../../components/orders/OrderComponents";
import { TrackingPageSkeleton } from "../../components/ui/PageSkeletons";
import { Badge, Button, Card, Dialog, Input } from "../../components/ui";

interface ChatTurn {
  role: "user" | "assistant";
  text: string;
  toolsCalled?: string[];
  grounded?: boolean;
  isError?: boolean;
}

export function TrackingPage() {
  const { orderId } = useParams();
  const {
    orders,
    riders,
    dataMode,
    isLoadingOrders,
    getTokenForRole,
    askSupportLive,
    applyOrderPatch,
    confirmOrderPaymentWebhook,
    setConnectionModalOpen,
    notify,
  } = useApp();

  const order = useMemo(
    () => orders.find((o) => o.id === orderId) ?? orders[0],
    [orders, orderId]
  );
  const rider = useMemo(
    () => (order?.riderId ? riders.find((r) => r.id === order.riderId) ?? null : null),
    [riders, order]
  );

  const [sseState, setSseState] = useState<"MOCK" | "CONNECTING" | "LIVE" | "FALLBACK">("MOCK");
  const [liveSnapshot, setLiveSnapshot] = useState<BackendTrackingSnapshot | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [question, setQuestion] = useState("");
  const [chat, setChat] = useState<ChatTurn[]>([
    {
      role: "assistant",
      text:
        dataMode === "live"
          ? "Hi! I'm Tomato Live Support powered by Azure OpenAI on Railway. Ask me where your order is or why it might be delayed — I only answer from real order tool calls."
          : "Hi! I'm Tomato Live Support. Ask me where your order is or why it might be delayed — I only answer from live verified order data.",
    },
  ]);

  // Optional webhook payment confirmation state (never hardcoded secret!)
  const [webhookSecret, setWebhookSecret] = useState("");
  const [confirmingPay, setConfirmingPay] = useState(false);
  const [legToKitchen, setLegToKitchen] = useState<LatLng[]>([]);
  const [legToCustomer, setLegToCustomer] = useState<LatLng[]>([]);

  // Real SSE live tracking subscription when in live mode
  useEffect(() => {
    if (dataMode !== "live" || !order) {
      setSseState("MOCK");
      setLiveSnapshot(null);
      return;
    }

    const token = getTokenForRole("CUSTOMER") ?? getTokenForRole("RESTAURANT") ?? getTokenForRole("RIDER");
    if (!token) {
      setSseState("FALLBACK");
      return;
    }

    let cancelled = false;
    let source: EventSource | null = null;
    let pollTimer: number | null = null;

    const applySnapshot = (snap: BackendTrackingSnapshot) => {
      if (cancelled) return;
      setLiveSnapshot(snap);
      const riderLoc = snap.rider?.location
        ? { lat: snap.rider.location.latitude, lng: snap.rider.location.longitude }
        : null;
      const destLoc =
        snap.destination?.latitude !== null &&
        snap.destination?.longitude !== null &&
        snap.destination?.latitude !== undefined &&
        snap.destination?.longitude !== undefined
          ? { lat: snap.destination.latitude, lng: snap.destination.longitude }
          : null;
      const restLoc =
        snap.restaurant?.latitude !== null &&
        snap.restaurant?.longitude !== null &&
        snap.restaurant?.latitude !== undefined &&
        snap.restaurant?.longitude !== undefined
          ? { lat: snap.restaurant.latitude, lng: snap.restaurant.longitude }
          : null;
      applyOrderPatch(order.id, {
        status: snap.orderStatus,
        deliveryStatus: snap.delivery?.status ?? order.deliveryStatus,
        riderId: snap.rider?.id ?? order.riderId,
        etaMinutes: snap.eta?.minutes ?? order.etaMinutes,
        distanceRemainingKm: snap.eta?.distanceKm ?? order.distanceRemainingKm,
        ...(destLoc ? { deliveryLocation: destLoc, deliveryAddress: snap.destination.address || order.deliveryAddress } : {}),
        ...(restLoc ? { restaurantLocation: restLoc, restaurantAddress: snap.restaurant.address || order.restaurantAddress } : {}),
        ...(riderLoc
          ? {
              riderLocation: riderLoc,
              riderTrail: [...(order.riderTrail ?? []).slice(-20), riderLoc],
            }
          : {}),
        updatedAt: snap.updatedAt,
      });
    };

    const startStream = async () => {
      setSseState("CONNECTING");
      try {
        // Initial snapshot
        const snap = await apiClient.getTrackingSnapshot(order.id, token);
        applySnapshot(snap);

        const ticket = await apiClient.createSseTicket(order.id, token);
        if (cancelled) return;

        const streamUrl = apiClient.getSseStreamUrl(order.id, ticket);
        source = new EventSource(streamUrl);

        source.onopen = () => {
          if (!cancelled) setSseState("LIVE");
        };

        source.addEventListener("snapshot", (ev) => {
          try {
            const payload = JSON.parse((ev as MessageEvent).data) as BackendTrackingSnapshot;
            applySnapshot(payload);
            setSseState("LIVE");
          } catch {
            // ignore malformed frame
          }
        });

        source.addEventListener("location", (ev) => {
          try {
            const loc = JSON.parse((ev as MessageEvent).data) as {
              latitude: number;
              longitude: number;
            };
            if (cancelled || typeof loc.latitude !== "number") return;
            const nextLoc = { lat: loc.latitude, lng: loc.longitude };
            applyOrderPatch(order.id, {
              riderLocation: nextLoc,
              riderTrail: [...(order.riderTrail ?? []).slice(-20), nextLoc],
              updatedAt: new Date().toISOString(),
            });
          } catch {
            // ignore
          }
        });

        source.addEventListener("eta", (ev) => {
          try {
            const eta = JSON.parse((ev as MessageEvent).data) as {
              minutes?: number;
              distanceKm?: number;
            };
            if (cancelled) return;
            applyOrderPatch(order.id, {
              etaMinutes: eta.minutes ?? order.etaMinutes,
              distanceRemainingKm: eta.distanceKm ?? order.distanceRemainingKm,
            });
          } catch {
            // ignore
          }
        });

        source.addEventListener("status", (ev) => {
          try {
            const st = JSON.parse((ev as MessageEvent).data) as {
              orderStatus?: typeof order.status;
              deliveryStatus?: typeof order.deliveryStatus;
            };
            if (cancelled) return;
            applyOrderPatch(order.id, {
              ...(st.orderStatus ? { status: st.orderStatus } : {}),
              ...(st.deliveryStatus ? { deliveryStatus: st.deliveryStatus } : {}),
            });
          } catch {
            // ignore
          }
        });

        source.addEventListener("completed", () => {
          source?.close();
          if (!cancelled) setSseState("LIVE");
        });

        source.onerror = () => {
          if (!cancelled) {
            setSseState("FALLBACK");
            source?.close();
          }
        };
      } catch {
        if (!cancelled) setSseState("FALLBACK");
        // Gentle fallback polling if SSE ticket isn't issued
        pollTimer = window.setInterval(async () => {
          try {
            const snap = await apiClient.getTrackingSnapshot(order.id, token);
            applySnapshot(snap);
          } catch {
            // ignore transient errors
          }
        }, 6000);
      }
    };

    void startStream();

    return () => {
      cancelled = true;
      source?.close();
      if (pollTimer !== null) window.clearInterval(pollTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataMode, order?.id]);

  const markers = useMemo<MapMarkerSpec[]>(() => {
    if (!order) return [];
    const list: MapMarkerSpec[] = [
      {
        id: "rest",
        position: order.restaurantLocation,
        kind: "restaurant",
        label: liveSnapshot?.restaurant?.name ?? order.restaurantName,
        sublabel: liveSnapshot?.restaurant?.address ?? order.restaurantAddress,
      },
      {
        id: "cust",
        position: order.deliveryLocation,
        kind: "customer",
        label: "Delivery Address",
        sublabel: order.deliveryAddress,
      },
    ];
    if (order.riderLocation && order.status !== "DELIVERED") {
      list.push({
        id: "rider",
        position: order.riderLocation,
        kind: "rider",
        label: liveSnapshot?.rider?.name ?? rider?.name ?? "Assigned Rider",
        sublabel: order.etaMinutes !== null ? `ETA ${order.etaMinutes} min · Live` : "En route",
      });
    }
    return list;
  }, [order, rider, liveSnapshot]);

  // Fetch real street routes so tracking always displays the full path to the actual customer address
  useEffect(() => {
    if (!order) return;
    let cancelled = false;
    const isPickedUp =
      order.status === "OUT_FOR_DELIVERY" || order.deliveryStatus === "PICKED_UP";

    const loadRoutes = async () => {
      if (isPickedUp && order.riderLocation) {
        setLegToKitchen([]);
        const toCust = await fetchStreetRoute(order.riderLocation, order.deliveryLocation);
        if (!cancelled) setLegToCustomer(toCust);
      } else {
        const tasks: [Promise<LatLng[]>, Promise<LatLng[]>] = [
          order.riderLocation
            ? fetchStreetRoute(order.riderLocation, order.restaurantLocation)
            : Promise.resolve([]),
          fetchStreetRoute(order.restaurantLocation, order.deliveryLocation),
        ];
        const [toKit, kitToCust] = await Promise.all(tasks);
        if (!cancelled) {
          setLegToKitchen(toKit);
          setLegToCustomer(kitToCust);
        }
      }
    };

    void loadRoutes();
    return () => {
      cancelled = true;
    };
  }, [
    order?.id,
    order?.status,
    order?.deliveryStatus,
    order?.riderLocation?.lat.toFixed(4),
    order?.riderLocation?.lng.toFixed(4),
    order?.restaurantLocation.lat,
    order?.restaurantLocation.lng,
    order?.deliveryLocation.lat,
    order?.deliveryLocation.lng,
  ]);

  const routes = useMemo<MapRouteSpec[]>(() => {
    if (!order) return [];
    const list: MapRouteSpec[] = [];
    const isPickedUp =
      order.status === "OUT_FOR_DELIVERY" || order.deliveryStatus === "PICKED_UP";
    if (order.riderTrail.length > 1) {
      list.push({ points: order.riderTrail, color: "#E76814" });
    }
    if (isPickedUp && order.riderLocation) {
      list.push({
        points:
          legToCustomer.length >= 2
            ? legToCustomer
            : [order.riderLocation, order.deliveryLocation],
        color: "#891A10",
        dashed: true,
      });
    } else {
      if (order.riderLocation) {
        list.push({
          points:
            legToKitchen.length >= 2
              ? legToKitchen
              : [order.riderLocation, order.restaurantLocation],
          color: "#E76814",
          dashed: true,
        });
      }
      list.push({
        points:
          legToCustomer.length >= 2
            ? legToCustomer
            : [order.restaurantLocation, order.deliveryLocation],
        color: "#891A10",
        dashed: true,
      });
    }
    return list;
  }, [order, legToKitchen, legToCustomer]);

  if (isLoadingOrders && !order) {
    return <TrackingPageSkeleton />;
  }

  if (!order) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-20 text-center space-y-3">
        <h1 className="font-display text-2xl font-bold">No order to track yet</h1>
        <p className="text-sm text-[#6C5249]">
          {dataMode === "live"
            ? "Sign in (or start a 1-Click Live Sandbox) and place an order to see real SSE tracking."
            : "Place an order from any restaurant to watch live tracking."}
        </p>
        <div className="flex justify-center gap-3 pt-2">
          {dataMode === "live" && (
            <Button onClick={() => setConnectionModalOpen(true)}>Connect / Sign In</Button>
          )}
          <Link to="/restaurants">
            <Button variant="outline">Browse Restaurants</Button>
          </Link>
        </div>
      </div>
    );
  }

  const askAi = async (promptText: string) => {
    const q = promptText.trim();
    if (!q || aiBusy) return;
    setQuestion("");
    setChat((prev) => [...prev, { role: "user", text: q }]);
    setAiBusy(true);
    try {
      const reply = await askSupportLive(q, order);
      setChat((prev) => [
        ...prev,
        {
          role: "assistant",
          text: reply.answer,
          toolsCalled: reply.toolsCalled,
          grounded: reply.grounded,
        },
      ]);
    } catch (err) {
      setChat((prev) => [
        ...prev,
        {
          role: "assistant",
          text: err instanceof Error ? err.message : "Could not reach AI Support.",
          isError: true,
        },
      ]);
    } finally {
      setAiBusy(false);
    }
  };

  const handleWebhookConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!webhookSecret.trim()) return;
    setConfirmingPay(true);
    try {
      await confirmOrderPaymentWebhook(order.id, order.totalAmountPaise, webhookSecret.trim());
      setWebhookSecret("");
    } catch (err) {
      notify(
        "Webhook rejected",
        err instanceof Error ? err.message : "Check webhook secret",
        "error"
      );
    } finally {
      setConfirmingPay(false);
    }
  };

  const riderDisplayName = liveSnapshot?.rider?.name ?? rider?.name;

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 pb-24">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to="/orders"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#E5DEC9] bg-white text-[#714236] hover:border-[#E76814]"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-xl sm:text-2xl font-extrabold text-[#231410]">
                Order {order.code}
              </h1>
              <OrderStatusBadge status={order.status} />
              <Badge
                tone={
                  sseState === "LIVE"
                    ? "success"
                    : sseState === "CONNECTING"
                      ? "warning"
                      : "neutral"
                }
              >
                <Radio className={`h-3 w-3 ${sseState === "LIVE" ? "animate-pulse" : ""}`} />
                {sseState === "LIVE"
                  ? "SSE Live"
                  : sseState === "CONNECTING"
                    ? "Connecting..."
                    : sseState === "FALLBACK"
                      ? "Polling"
                      : "Simulated Stream"}
              </Badge>
            </div>
            <p className="text-xs text-[#6C5249]">
              {order.restaurantName} ·{" "}
              {dataMode === "live" ? "Connected to Railway backend" : "Offline preview mode"}
            </p>
          </div>
        </div>
        <Button variant="outline" onClick={() => setAiOpen(true)}>
          <Sparkles className="h-4 w-4 text-[#E76814]" /> AI Order Support
        </Button>
      </div>

      {/* Live PLACED payment webhook confirmation bar */}
      {dataMode === "live" && order.status === "PLACED" && (
        <Card className="mb-5 border-amber-300 bg-amber-50/80 p-4">
          <form onSubmit={handleWebhookConfirm} className="flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-[220px]">
              <p className="text-xs font-extrabold text-amber-950 inline-flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 text-[#E76814]" /> Payment Pending (M6 Gate)
              </p>
              <p className="text-[11px] text-amber-900 mt-0.5">
                Order stays <strong>PLACED</strong> until a signed HMAC-SHA256 webhook arrives at{" "}
                <code className="rounded bg-white/80 px-1">POST /api/payments/webhook</code>. Enter
                your deployment webhook secret to sign and confirm now:
              </p>
            </div>
            <Input
              type="password"
              value={webhookSecret}
              onChange={(e) => setWebhookSecret(e.target.value)}
              placeholder="Webhook secret (never saved)"
              className="w-56 bg-white"
            />
            <Button type="submit" disabled={confirmingPay || !webhookSecret.trim()}>
              {confirmingPay ? "Signing..." : "Confirm via Webhook"}
            </Button>
          </form>
        </Card>
      )}

      {/* Main Signature Split: Large Map + Rich Progress Panel */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8 flex flex-col gap-4">
          <div className="relative">
            <DeliveryMap
              markers={markers}
              routes={routes}
              className="h-[420px] sm:h-[520px] shadow-[var(--shadow-card)]"
            />
            {/* Floating ETA Pill */}
            <motion.div
              key={order.etaMinutes}
              initial={{ y: -4, opacity: 0.85 }}
              animate={{ y: 0, opacity: 1 }}
              className="absolute right-3 top-3 z-[400] flex items-center gap-3 rounded-2xl border border-[#E5DEC9] bg-white/95 px-4 py-2.5 shadow-[var(--shadow-floating)] backdrop-blur-md"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E76814] text-white">
                <Clock className="h-5 w-5" />
              </span>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#714236]">
                  {order.status === "DELIVERED" ? "Completed" : "Estimated Arrival"}
                </p>
                <p className="font-display text-lg font-extrabold text-[#231410]">
                  {order.status === "DELIVERED"
                    ? "Delivered"
                    : order.etaMinutes !== null
                      ? `${order.etaMinutes} min`
                      : "Assigning..."}
                </p>
              </div>
            </motion.div>
          </div>

          {/* Rider / Restaurant Info Bar */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Card className="p-4 flex items-center gap-3.5">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#891A10]/10 text-[#891A10]">
                <Store className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#714236]">
                  Kitchen
                </p>
                <p className="font-display text-sm font-bold text-[#231410] truncate">
                  {order.restaurantName}
                </p>
                <p className="text-xs text-[#6C5249] truncate">{order.restaurantAddress}</p>
              </div>
            </Card>

            <Card className="p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#E76814] font-display text-sm font-extrabold text-white">
                  {rider ? rider.avatarInitials : <Bike className="h-5 w-5" />}
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#714236]">
                    Delivery Partner
                  </p>
                  <p className="font-display text-sm font-bold text-[#231410] truncate">
                    {riderDisplayName ?? "Matching nearest rider..."}
                  </p>
                  <p className="text-xs text-[#6C5249] inline-flex items-center gap-1">
                    {riderDisplayName ? (
                      <>
                        <Star className="h-3 w-3 fill-[#DC8236] text-[#DC8236]" />
                        {rider?.rating ?? 4.9} · {liveSnapshot?.rider?.vehicleModel ?? rider?.vehicleModel ?? "Live Rider"}
                      </>
                    ) : (
                      "Async queue active"
                    )}
                  </p>
                </div>
              </div>
              {riderDisplayName && (
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F3EFE4] text-[#714236]">
                  <Phone className="h-4 w-4" />
                </span>
              )}
            </Card>
          </div>
        </div>

        {/* Timeline & Order Details */}
        <aside className="lg:col-span-4 space-y-5">
          <Card className="p-5">
            <div className="mb-5 flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-[#231410]">
                Live Progress
              </h2>
              {order.distanceRemainingKm !== null && order.status !== "DELIVERED" && (
                <Badge tone="orange">
                  <Navigation className="h-3 w-3" /> {order.distanceRemainingKm.toFixed(1)} km
                </Badge>
              )}
            </div>
            <OrderTimeline order={order} />
          </Card>

          <Card className="p-5">
            <h3 className="font-display text-sm font-bold text-[#231410] mb-3 inline-flex items-center gap-1.5">
              <MapPin className="h-4 w-4 text-[#E76814]" /> Delivering To
            </h3>
            <p className="text-xs leading-relaxed text-[#6C5249] mb-4">
              {order.deliveryAddress}
            </p>
            {order.items.length > 0 && (
              <div className="border-t border-[#E5DEC9] pt-4 space-y-2 mb-4">
                {order.items.map((item) => (
                  <div key={item.menuItemId} className="flex justify-between text-xs">
                    <span className="font-medium text-[#231410]">
                      {item.quantity}× {item.itemName}
                    </span>
                    <span className="font-semibold text-[#714236]">
                      {formatINR(item.subtotalPaise)}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <PriceBreakdown
              subtotalPaise={order.subtotalPaise}
              deliveryFeePaise={order.deliveryFeePaise}
              taxPaise={order.taxPaise}
              discountPaise={order.discountPaise}
              totalPaise={order.totalAmountPaise}
            />
          </Card>
        </aside>
      </div>

      {/* Grounded AI Support Dialog */}
      <Dialog
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        title="Tomato Live AI Support"
        subtitle={
          dataMode === "live"
            ? "Live Azure OpenAI via POST /api/support/ask"
            : "Grounded answers via read-only order & delivery tool calls"
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {["Where is my order?", "Why is it late?", "What is my ETA?"].map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => void askAi(chip)}
                className="rounded-full border border-[#E5DEC9] bg-[#FBF8F3] px-3 py-1 text-xs font-semibold text-[#714236] hover:border-[#E76814] hover:text-[#E76814] cursor-pointer"
              >
                {chip}
              </button>
            ))}
          </div>

          <div className="max-h-72 overflow-y-auto space-y-3 rounded-2xl border border-[#E5DEC9] bg-[#FBF8F3] p-4">
            {chat.map((turn, idx) => (
              <div
                key={idx}
                className={turn.role === "user" ? "flex justify-end" : "flex justify-start"}
              >
                <div
                  className={
                    turn.role === "user"
                      ? "max-w-[85%] rounded-2xl rounded-tr-sm bg-[#E76814] px-3.5 py-2.5 text-xs font-medium text-white"
                      : turn.isError
                        ? "max-w-[90%] rounded-2xl rounded-tl-sm border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs leading-relaxed text-[#891A10]"
                        : "max-w-[90%] rounded-2xl rounded-tl-sm border border-[#E5DEC9] bg-white px-3.5 py-2.5 text-xs leading-relaxed text-[#231410]"
                  }
                >
                  {turn.role === "assistant" && !turn.isError && (
                    <span className="mb-1 inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#891A10]">
                      <Bot className="h-3 w-3" /> {turn.grounded ? "Grounded Verified Answer" : "Assistant"}
                    </span>
                  )}
                  <p>{turn.text}</p>
                  {turn.toolsCalled && turn.toolsCalled.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {turn.toolsCalled.map((t) => (
                        <span
                          key={t}
                          className="rounded-md bg-[#F3EFE4] px-1.5 py-0.5 font-mono text-[10px] text-[#714236]"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {aiBusy && (
              <div className="text-xs font-semibold text-[#714236] animate-pulse">
                Calling live order tools...
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void askAi(question);
            }}
            className="flex gap-2"
          >
            <Input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about your order status or delay..."
            />
            <Button type="submit" size="icon" disabled={aiBusy}>
              <Send className="h-4 w-4" />
            </Button>
          </form>
        </div>
      </Dialog>
    </div>
  );
}
