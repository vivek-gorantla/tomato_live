import React, { useMemo, useState } from "react";
import { AlertTriangle, Bike, CheckCircle2, Flame, Package, Radio } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { computeLocalSurge } from "../../services/apiAdapter";
import { isValidNearBengaluru } from "../../services/mappers";
import { cn } from "../../lib/utils";
import { ActivityFeed } from "../../components/analytics/AnalyticsCharts";
import { DeliveryMap, type MapMarkerSpec, type MapRouteSpec } from "../../components/maps/DeliveryMap";
import { AdminOverviewSkeleton } from "../../components/ui/PageSkeletons";
import { Badge, Card, MetricCard } from "../../components/ui";

type MapFilter = "ALL" | "DELIVERIES" | "AVAILABLE" | "DELAYED";

export function AdminOverviewPage() {
  const {
    orders,
    riders,
    restaurants,
    activity,
    dataMode,
    liveSurge,
    liveDelayCount,
    isLoadingCatalog,
    isLoadingOrders,
  } = useApp();
  const [filter, setFilter] = useState<MapFilter>("ALL");

  const localSurge = useMemo(() => computeLocalSurge(orders, riders), [orders, riders]);
  const surge = dataMode === "live" && liveSurge ? liveSurge : localSurge;
  const activeOrders = orders.filter((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED");
  const delayedOrders = activeOrders.filter((o) => (o.delayMinutes ?? 0) > 0);
  const availableRiders = riders.filter((r) => r.status === "AVAILABLE");
  const busyRiders = riders.filter((r) => r.status === "ON_DELIVERY");
  const unassigned = activeOrders.filter((o) => o.status === "READY_FOR_PICKUP" && !o.riderId);

  const markers = useMemo<MapMarkerSpec[]>(() => {
    const list: MapMarkerSpec[] = [];
    if (filter === "ALL" || filter === "DELIVERIES") {
      restaurants
        .filter((r) => r.isOpen && isValidNearBengaluru(r.location.lat, r.location.lng))
        .forEach((r) => {
          list.push({ id: r.id, position: r.location, kind: "restaurant", label: r.name, sublabel: r.address });
        });
    }
    riders.forEach((r) => {
      if (filter === "AVAILABLE" && r.status !== "AVAILABLE") return;
      if (filter === "DELIVERIES" && r.status !== "ON_DELIVERY") return;
      if (filter === "DELAYED") return;
      list.push({
        id: r.id,
        position: r.location,
        kind: r.status === "ON_DELIVERY" ? "rider" : "rider-idle",
        label: r.name,
        sublabel: `${r.status} · ${r.activeOrderIds.length}/${r.capacity} orders`,
      });
    });
    activeOrders.forEach((o) => {
      if (filter === "AVAILABLE") return;
      if (filter === "DELAYED" && !(o.delayMinutes && o.delayMinutes > 0)) return;
      list.push({
        id: `dest-${o.id}`,
        position: o.deliveryLocation,
        kind: "customer",
        label: `${o.code} Destination`,
        sublabel: `${o.status}${(o.delayMinutes ?? 0) > 0 ? ` · Delayed +${o.delayMinutes}m` : ""}`,
      });
    });
    return list;
  }, [filter, restaurants, riders, activeOrders]);

  const routes = useMemo<MapRouteSpec[]>(() => {
    if (filter === "AVAILABLE") return [];
    return activeOrders
      .filter((o) => (filter === "DELAYED" ? (o.delayMinutes ?? 0) > 0 : Boolean(o.riderLocation)))
      .map((o) => ({
        points: [o.riderLocation ?? o.restaurantLocation, o.deliveryLocation],
        color: (o.delayMinutes ?? 0) > 0 ? "#B8210F" : "#E76814",
        dashed: true,
      }));
  }, [activeOrders, filter]);

  if (isLoadingCatalog || isLoadingOrders) {
    return <AdminOverviewSkeleton />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#231410]">
            Operations Control Tower
          </h1>
          <p className="mt-1 text-sm text-[#6C5249]">
            Live fleet visibility, dispatch queue health & surge telemetry (sample data)
          </p>
        </div>
        <div className="inline-flex items-center gap-2 rounded-2xl border border-[#E5DEC9] bg-white px-4 py-2 text-xs font-bold shadow-sm">
          <Flame className={cn("h-4 w-4", surge.level === "NORMAL" ? "text-emerald-600" : "text-[#B8210F]")} />
          Zone Surge: <span className="text-[#891A10]">{surge.level} ({surge.multiplier}x)</span>
          <span className="text-[#6C5249]">· {surge.recommendedRadiusKm} km radius</span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <MetricCard label="Active Orders" value={activeOrders.length} delta={`${unassigned.length} waiting dispatch`} icon={<Package className="h-5 w-5" />} accent="orange" />
        <MetricCard label="Available Riders" value={availableRiders.length} delta={`${busyRiders.length} on active delivery`} icon={<Bike className="h-5 w-5" />} accent="emerald" />
        <MetricCard label="Delayed Orders" value={dataMode === "live" && liveDelayCount !== null ? liveDelayCount : delayedOrders.length} delta={dataMode === "live" && liveSurge ? "Live backend count" : "AI delay tagged"} icon={<AlertTriangle className="h-5 w-5" />} accent="tomato" />
        <MetricCard label="Delivered Today" value={orders.filter((o) => o.status === "DELIVERED").length} delta="0 double assignments" icon={<CheckCircle2 className="h-5 w-5" />} accent="brown" />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="xl:col-span-8 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: "ALL", label: "All Entities" },
                { id: "DELIVERIES", label: "Active Deliveries" },
                { id: "AVAILABLE", label: "Available Riders" },
                { id: "DELAYED", label: `Delayed (${delayedOrders.length})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={cn(
                  "rounded-full border px-3.5 py-1.5 text-xs font-bold transition cursor-pointer",
                  filter === f.id
                    ? "border-[#E76814] bg-[#E76814] text-white"
                    : "border-[#E5DEC9] bg-white text-[#714236] hover:border-[#E76814]"
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
          <DeliveryMap markers={markers} routes={routes} className="h-[460px] shadow-[var(--shadow-card)]" />
        </div>

        <div className="xl:col-span-4 space-y-4">
          <Card className="p-5">
            <h2 className="font-display text-base font-bold text-[#231410] mb-3 inline-flex items-center gap-2">
              <Radio className="h-4 w-4 text-[#891A10]" /> Fleet Status
            </h2>
            <div className="space-y-2.5">
              {riders.map((r) => (
                <div key={r.id} className="flex items-center justify-between rounded-xl bg-[#FBF8F3] px-3 py-2.5 text-xs">
                  <div>
                    <p className="font-bold text-[#231410]">{r.name}</p>
                    <p className="text-[11px] text-[#6C5249]">
                      Capacity {r.activeOrderIds.length}/{r.capacity} · {r.vehicleReg}
                    </p>
                  </div>
                  <Badge tone={r.status === "AVAILABLE" ? "success" : r.status === "ON_DELIVERY" ? "orange" : "neutral"}>
                    {r.status}
                  </Badge>
                </div>
              ))}
            </div>
          </Card>

          <ActivityFeed events={activity} />
        </div>
      </div>
    </div>
  );
}
