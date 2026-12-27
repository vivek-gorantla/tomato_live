import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Bike,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  HeartPulse,
  LocateFixed,
  MapPin,
  Navigation,
  PackageCheck,
  Pause,
  Play,
  Radio,
  RefreshCw,
  ShoppingBag,
  Store,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { cn, formatINR, haversineKm } from "../../lib/utils";
import { fetchStreetRoute } from "../../lib/routing";
import type { LatLng } from "../../types";
import {
  DeliveryMap,
  type MapMarkerSpec,
  type MapRouteSpec,
} from "../../components/maps/DeliveryMap";
import { OrderStatusBadge } from "../../components/orders/OrderComponents";
import { RiderDeliverySkeleton } from "../../components/ui/PageSkeletons";
import { Badge, Button, Card, EmptyState } from "../../components/ui";

const STEPS = [
  { key: "ASSIGNED", label: "Assigned" },
  { key: "ARRIVED_AT_RESTAURANT", label: "At Kitchen" },
  { key: "PICKED_UP", label: "Picked Up" },
  { key: "DELIVERED", label: "Delivered" },
] as const;

export function RiderDeliveryPage() {
  const {
    orders,
    riders,
    activeRiderId,
    advanceDelivery,
    sendRiderLocationPing,
    sendRiderHeartbeat,
    refreshLiveData,
    isLoadingOrders,
    isSyncing,
    dataMode,
    notify,
  } = useApp();
  const navigate = useNavigate();

  const rider = riders.find((r) => r.id === activeRiderId) ?? riders[0];
  const activeOrders = useMemo(
    () =>
      rider
        ? orders.filter((o) => o.riderId === rider.id && o.status !== "DELIVERED")
        : [],
    [orders, rider]
  );

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [autoDrive, setAutoDrive] = useState(false);
  const [pingCount, setPingCount] = useState(0);
  const [lastPingAt, setLastPingAt] = useState<string | null>(null);
  const [legToKitchen, setLegToKitchen] = useState<LatLng[]>([]);
  const [legToCustomer, setLegToCustomer] = useState<LatLng[]>([]);

  const order =
    activeOrders.find((o) => o.id === selectedOrderId) ?? activeOrders[0];

  const isPickedUp =
    order?.deliveryStatus === "PICKED_UP" || order?.status === "OUT_FOR_DELIVERY";
  const targetCoords: LatLng | null = order
    ? isPickedUp
      ? order.deliveryLocation
      : order.restaurantLocation
    : null;
  const currentCoords: LatLng | null =
    order?.riderLocation ?? rider?.location ?? null;

  const latestRef = useRef({ order, rider, currentCoords, targetCoords });
  latestRef.current = { order, rider, currentCoords, targetCoords };

  const pushPing = async (coords: LatLng, label?: string) => {
    if (!rider) return;
    await sendRiderLocationPing(rider.id, coords, 8.2);
    setPingCount((c) => c + 1);
    setLastPingAt(new Date().toLocaleTimeString());
    if (label) {
      notify(label, `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`, "info");
    }
  };

  const stepTowardTarget = async (fraction = 0.25) => {
    const { currentCoords: cur, targetCoords: tgt } = latestRef.current;
    if (!cur || !tgt) return;
    const dist = haversineKm(cur, tgt);
    if (dist <= 0.04) {
      setAutoDrive(false);
      await pushPing(tgt, "Arrived at target pin");
      return;
    }
    const next: LatLng = {
      lat: cur.lat + (tgt.lat - cur.lat) * fraction,
      lng: cur.lng + (tgt.lng - cur.lng) * fraction,
    };
    await pushPing(next);
  };

  // Auto-drive simulated GPS loop (fires real Railway location pings every 2.5s!)
  useEffect(() => {
    if (!autoDrive || !rider || !order) return;
    const timer = window.setInterval(() => {
      void stepTowardTarget(0.22);
    }, 2500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoDrive, rider?.id, order?.id]);

  // Stop auto-drive when order finishes
  useEffect(() => {
    if (!order && autoDrive) setAutoDrive(false);
  }, [order, autoDrive]);

  const markers = useMemo<MapMarkerSpec[]>(() => {
    if (!order || !rider) return [];
    return [
      {
        id: "rest",
        position: order.restaurantLocation,
        kind: "restaurant",
        label: order.restaurantName,
        sublabel: order.restaurantAddress,
      },
      {
        id: "cust",
        position: order.deliveryLocation,
        kind: "customer",
        label: order.customerName,
        sublabel: order.deliveryAddress,
      },
      {
        id: "rider",
        position: order.riderLocation ?? rider.location,
        kind: "rider",
        label: "You",
        sublabel: autoDrive ? "Auto-driving · GPS live" : "Tap map to move & ping",
      },
    ];
  }, [order, rider, autoDrive]);

  // Fetch real street routes so both legs (Rider -> Kitchen & Kitchen/Rider -> Customer) follow actual roads
  useEffect(() => {
    if (!order || !currentCoords) return;
    let cancelled = false;

    const loadRoutes = async () => {
      if (isPickedUp) {
        setLegToKitchen([]);
        const toCust = await fetchStreetRoute(currentCoords, order.deliveryLocation);
        if (!cancelled) setLegToCustomer(toCust);
      } else {
        const [toKit, kitToCust] = await Promise.all([
          fetchStreetRoute(currentCoords, order.restaurantLocation),
          fetchStreetRoute(order.restaurantLocation, order.deliveryLocation),
        ]);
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
    isPickedUp,
    currentCoords?.lat.toFixed(4),
    currentCoords?.lng.toFixed(4),
    order?.restaurantLocation.lat,
    order?.restaurantLocation.lng,
    order?.deliveryLocation.lat,
    order?.deliveryLocation.lng,
  ]);

  const routes = useMemo<MapRouteSpec[]>(() => {
    if (!order || !rider || !currentCoords) return [];
    const list: MapRouteSpec[] = [];
    // Traveled breadcrumb trail
    if (order.riderTrail.length > 1) {
      list.push({ points: order.riderTrail, color: "#E76814" });
    }
    if (isPickedUp) {
      // Active route directly from rider to actual customer delivery address
      list.push({
        points:
          legToCustomer.length >= 2
            ? legToCustomer
            : [currentCoords, order.deliveryLocation],
        color: "#891A10",
        dashed: true,
      });
    } else {
      // Leg 1: Rider -> Kitchen (active leg)
      list.push({
        points:
          legToKitchen.length >= 2
            ? legToKitchen
            : [currentCoords, order.restaurantLocation],
        color: "#E76814",
        dashed: true,
      });
      // Leg 2: Kitchen -> Actual Customer Address (always shown!)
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
  }, [order, rider, currentCoords, isPickedUp, legToKitchen, legToCustomer]);

  if (isLoadingOrders) {
    return <RiderDeliverySkeleton />;
  }

  if (!order || !rider) {
    return (
      <EmptyState
        icon={<Navigation className="h-6 w-6" />}
        title="No active delivery"
        description="Accept an incoming dispatch offer from Rider Home to start navigating and sending live GPS pings."
        action={<Button onClick={() => navigate("/rider")}>Back to Offers</Button>}
      />
    );
  }

  const distanceToCustomerKm =
    currentCoords && order
      ? haversineKm(currentCoords, order.deliveryLocation).toFixed(2)
      : "—";

  const remainingKm =
    currentCoords && targetCoords
      ? haversineKm(currentCoords, targetCoords).toFixed(2)
      : "—";
  const currentStepIdx =
    order.deliveryStatus === "DELIVERED"
      ? 3
      : isPickedUp
        ? 2
        : order.deliveryStatus === "ARRIVED_AT_RESTAURANT"
          ? 1
          : 0;

  const googleMapsUrl = targetCoords
    ? `https://www.google.com/maps/dir/?api=1&destination=${targetCoords.lat},${targetCoords.lng}`
    : "#";

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      notify("Copied!", label, "success");
    } catch {
      notify("Copy failed", value, "info");
    }
  };

  const runAction = async (
    next: "ARRIVED_AT_RESTAURANT" | "PICKED_UP" | "DELIVERED"
  ) => {
    setActionBusy(true);
    try {
      await advanceDelivery(order.id, next);
      if (next === "DELIVERED") {
        setAutoDrive(false);
        navigate("/rider/history");
      }
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header + Quick Toolbar */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-display text-xl sm:text-2xl font-extrabold text-[#231410]">
              Delivery {order.code}
            </h1>
            <OrderStatusBadge status={order.status} />
          </div>
          <p className="text-xs text-[#6C5249] mt-0.5">
            {isPickedUp ? (
              <>
                Drop off at customer · <strong className="text-[#891A10]">{distanceToCustomerKm} km</strong> remaining
              </>
            ) : (
              <>
                Heading to kitchen (<strong className="text-[#E76814]">{remainingKm} km</strong>) · Customer drop-off{" "}
                <strong className="text-[#891A10]">{distanceToCustomerKm} km</strong> away
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => void refreshLiveData()}
            disabled={isSyncing}
          >
            <RefreshCw className={cn("h-3.5 w-3.5", isSyncing && "animate-spin")} />
            Sync
          </Button>
          <Link to={`/track/${order.id}`}>
            <Button size="sm" variant="outline">
              <Radio className="h-3.5 w-3.5 text-[#891A10]" />
              Customer View
            </Button>
          </Link>
        </div>
      </div>

      {/* Multi-order batch switcher when rider carries 2 orders */}
      {activeOrders.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#714236]">
            Active Batch ({activeOrders.length}):
          </span>
          {activeOrders.map((ao) => (
            <button
              key={ao.id}
              type="button"
              onClick={() => setSelectedOrderId(ao.id)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-bold transition cursor-pointer",
                ao.id === order.id
                  ? "border-[#E76814] bg-[#E76814] text-white"
                  : "border-[#E5DEC9] bg-white text-[#714236] hover:border-[#E76814]"
              )}
            >
              {ao.code}
            </button>
          ))}
        </div>
      )}

      {/* Stage Stepper */}
      <Card className="p-3.5">
        <div className="grid grid-cols-4 gap-2">
          {STEPS.map((st, idx) => {
            const done = idx <= currentStepIdx;
            const current = idx === currentStepIdx;
            return (
              <div key={st.key} className="flex flex-col items-center text-center gap-1.5">
                <div
                  className={cn(
                    "h-2 w-full rounded-full transition-all",
                    done ? "bg-[#E76814]" : "bg-[#E5DEC9]",
                    current && "ring-2 ring-[#E76814]/30"
                  )}
                />
                <span
                  className={cn(
                    "text-[10px] font-bold uppercase tracking-wider",
                    done ? "text-[#231410]" : "text-[#9A857C]"
                  )}
                >
                  {st.label}
                </span>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Primary Interactive Map (click anywhere to move & send GPS ping) */}
      <div className="relative">
        <DeliveryMap
          markers={markers}
          routes={routes}
          onMapClick={(coords) => void pushPing(coords, "Moved rider GPS")}
          className="h-[340px] sm:h-[400px] shadow-[var(--shadow-card)]"
        />
        <div className="pointer-events-none absolute right-3 top-3 z-[400] rounded-xl border border-[#E5DEC9] bg-white/94 px-3 py-1.5 text-[11px] font-semibold text-[#714236] shadow-sm backdrop-blur-sm">
          Tap anywhere on map to ping GPS
        </div>
      </div>

      {/* Big Primary Action Button + Explicit 3-Step Delivery Controls */}
      <Card className="p-4 space-y-3">
        {(!order.deliveryStatus || order.deliveryStatus === "ASSIGNED") && (
          <Button
            size="lg"
            className="w-full h-14 text-base"
            disabled={actionBusy}
            onClick={() => void runAction("ARRIVED_AT_RESTAURANT")}
          >
            <Store className="h-5 w-5" />
            {actionBusy ? "Updating..." : "1. Arrived at Restaurant"}
          </Button>
        )}
        {order.deliveryStatus === "ARRIVED_AT_RESTAURANT" && (
          <Button
            size="lg"
            className="w-full h-14 text-base"
            disabled={actionBusy}
            onClick={() => void runAction("PICKED_UP")}
          >
            <PackageCheck className="h-5 w-5" />
            {actionBusy ? "Updating..." : "2. Confirm Pickup & Start Ride"}
          </Button>
        )}
        {order.deliveryStatus === "PICKED_UP" && (
          <Button
            size="lg"
            className="w-full h-14 text-base bg-emerald-600 hover:bg-emerald-700"
            disabled={actionBusy}
            onClick={() => void runAction("DELIVERED")}
          >
            <CheckCircle2 className="h-5 w-5" />
            {actionBusy ? "Completing..." : "3. Mark Order Delivered to Customer"}
          </Button>
        )}

        {/* Always-visible 3-step progression controls so full delivery workflow is obvious */}
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            disabled={actionBusy || currentStepIdx >= 1}
            onClick={() => void runAction("ARRIVED_AT_RESTAURANT")}
            className={cn(
              "rounded-xl border px-2.5 py-2 text-[11px] font-bold transition",
              currentStepIdx >= 1
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 cursor-default"
                : "border-[#E76814] bg-[#E76814]/10 text-[#E76814] hover:bg-[#E76814] hover:text-white cursor-pointer"
            )}
          >
            {currentStepIdx >= 1 ? "✓ At Kitchen" : "1. Arrived"}
          </button>
          <button
            type="button"
            disabled={actionBusy || currentStepIdx < 1 || currentStepIdx >= 2}
            onClick={() => void runAction("PICKED_UP")}
            className={cn(
              "rounded-xl border px-2.5 py-2 text-[11px] font-bold transition",
              currentStepIdx >= 2
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 cursor-default"
                : currentStepIdx === 1
                  ? "border-[#E76814] bg-[#E76814]/10 text-[#E76814] hover:bg-[#E76814] hover:text-white cursor-pointer"
                  : "border-[#E5DEC9] bg-[#FBF8F3] text-[#9A857C] cursor-not-allowed"
            )}
          >
            {currentStepIdx >= 2 ? "✓ Picked Up" : "2. Pick Up"}
          </button>
          <button
            type="button"
            disabled={actionBusy || currentStepIdx < 2}
            onClick={() => void runAction("DELIVERED")}
            className={cn(
              "rounded-xl border px-2.5 py-2 text-[11px] font-bold transition",
              currentStepIdx === 2
                ? "border-emerald-600 bg-emerald-50 text-emerald-800 hover:bg-emerald-600 hover:text-white cursor-pointer"
                : "border-[#E5DEC9] bg-[#FBF8F3] text-[#9A857C] cursor-not-allowed"
            )}
          >
            3. Deliver
          </button>
        </div>

        {/* Secondary Navigation Shortcuts */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <a
            href={googleMapsUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E5DEC9] bg-[#FBF8F3] px-3 py-2 text-xs font-bold text-[#231410] hover:border-[#E76814] transition"
          >
            <ExternalLink className="h-3.5 w-3.5 text-[#E76814]" /> Maps App
          </a>
          <button
            type="button"
            onClick={() => void copyText(order.id, "Order UUID copied")}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E5DEC9] bg-[#FBF8F3] px-3 py-2 text-xs font-bold text-[#231410] hover:border-[#E76814] transition cursor-pointer"
          >
            <Copy className="h-3.5 w-3.5 text-[#714236]" /> Order ID
          </button>
          <button
            type="button"
            onClick={() =>
              void copyText(
                isPickedUp ? order.deliveryAddress : order.restaurantAddress,
                "Address copied"
              )
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E5DEC9] bg-[#FBF8F3] px-3 py-2 text-xs font-bold text-[#231410] hover:border-[#E76814] transition cursor-pointer"
          >
            <MapPin className="h-3.5 w-3.5 text-[#891A10]" /> Address
          </button>
          <button
            type="button"
            onClick={() => void sendRiderHeartbeat()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E5DEC9] bg-[#FBF8F3] px-3 py-2 text-xs font-bold text-[#231410] hover:border-emerald-600 transition cursor-pointer"
          >
            <HeartPulse className="h-3.5 w-3.5 text-emerald-600" /> Heartbeat
          </button>
        </div>
      </Card>

      {/* Live GPS Simulator & Telemetry Controls */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-extrabold text-[#231410] inline-flex items-center gap-2">
              <Bike className="h-4 w-4 text-[#E76814]" /> Live GPS Telemetry Controls
            </h2>
            <p className="text-[11px] text-[#6C5249]">
              {dataMode === "live"
                ? "Fires real POST /api/riders/:id/location pings to Railway so SSE tracking updates live."
                : "Moves the simulated rider marker along the route."}
            </p>
          </div>
          <Badge tone={autoDrive ? "success" : "neutral"}>
            <Radio className={cn("h-3 w-3", autoDrive && "animate-pulse")} />
            {autoDrive ? "Auto-Driving" : "Manual"}
          </Badge>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <Button
            variant={autoDrive ? "danger" : "primary"}
            onClick={() => setAutoDrive((v) => !v)}
          >
            {autoDrive ? (
              <>
                <Pause className="h-4 w-4" /> Pause Auto-Drive
              </>
            ) : (
              <>
                <Play className="h-4 w-4" /> Auto-Drive Route
              </>
            )}
          </Button>
          <Button variant="outline" onClick={() => void stepTowardTarget(0.25)}>
            <Navigation className="h-4 w-4 text-[#E76814]" /> Move 25% Closer
          </Button>
          <Button
            variant="outline"
            onClick={() =>
              targetCoords &&
              void pushPing(
                targetCoords,
                isPickedUp ? "Snapped to drop-off" : "Snapped to kitchen"
              )
            }
          >
            <LocateFixed className="h-4 w-4 text-[#891A10]" />
            {isPickedUp ? "Snap to Drop-off" : "Snap to Kitchen"}
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FBF8F3] px-3 py-2 text-[11px] font-mono text-[#714236]">
          <span>
            GPS:{" "}
            {currentCoords
              ? `${currentCoords.lat.toFixed(5)}, ${currentCoords.lng.toFixed(5)}`
              : "—"}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-3 w-3" />
            {lastPingAt ? `Last ping ${lastPingAt} (${pingCount} sent)` : "No manual ping yet"}
          </span>
        </div>
      </Card>

      {/* Stop Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Card
          className={cn(
            "p-4 flex items-start gap-3",
            !isPickedUp && "border-[#891A10]/45 ring-1 ring-[#891A10]/15"
          )}
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#891A10]/10 text-[#891A10]">
            <Store className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#714236]">
              Pickup {!isPickedUp && "· Next Stop"}
            </p>
            <p className="text-sm font-bold text-[#231410] truncate">
              {order.restaurantName}
            </p>
            <p className="text-xs text-[#6C5249]">{order.restaurantAddress}</p>
          </div>
        </Card>

        <Card
          className={cn(
            "p-4 flex items-start gap-3",
            isPickedUp && "border-[#E76814]/55 ring-1 ring-[#E76814]/20"
          )}
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E76814]/15 text-[#E76814]">
            <MapPin className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#714236]">
              Drop-off {isPickedUp && "· Next Stop"}
            </p>
            <p className="text-sm font-bold text-[#231410] truncate">
              {order.customerName}
            </p>
            <p className="text-xs text-[#6C5249]">{order.deliveryAddress}</p>
          </div>
        </Card>
      </div>

      {/* Order Items & Notes Checklist */}
      <Card className="p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-sm font-bold text-[#231410] inline-flex items-center gap-2">
            <ShoppingBag className="h-4 w-4 text-[#E76814]" /> Order Checklist
          </h3>
          <span className="font-display text-sm font-extrabold text-[#231410]">
            {formatINR(order.totalAmountPaise)}
          </span>
        </div>
        {order.items.length > 0 ? (
          <ul className="space-y-1.5 rounded-xl bg-[#FBF8F3] p-3 text-xs">
            {order.items.map((item) => (
              <li
                key={item.menuItemId}
                className="flex justify-between font-medium text-[#231410]"
              >
                <span>
                  {item.quantity}× {item.itemName}
                </span>
                <span className="text-[#714236]">{formatINR(item.subtotalPaise)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-[#6C5249]">
            Item count verified at restaurant counter. Order ref: {order.code}.
          </p>
        )}
        {order.notes && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <strong>Note:</strong> {order.notes}
          </div>
        )}
      </Card>
    </div>
  );
}
