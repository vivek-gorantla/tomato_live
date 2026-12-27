import React from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CheckCircle2, ChefHat, Clock, IndianRupee, ShoppingBag } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { formatINR } from "../../lib/utils";
import { ActivityFeed, RevenueChart, StatusDistributionChart } from "../../components/analytics/AnalyticsCharts";
import { OrderStatusBadge } from "../../components/orders/OrderComponents";
import { DashboardOverviewSkeleton } from "../../components/ui/PageSkeletons";
import { Button, Card, MetricCard } from "../../components/ui";

export function RestaurantOverviewPage() {
  const {
    orders,
    restaurants,
    activity,
    activeRestaurantId,
    transitionOrder,
    isLoadingCatalog,
    isLoadingOrders,
  } = useApp();

  if (isLoadingCatalog || isLoadingOrders) {
    return <DashboardOverviewSkeleton />;
  }

  const activeRestaurant = restaurants.find((r) => r.id === activeRestaurantId);
  const restOrders = orders.filter((o) => o.restaurantId === activeRestaurantId);
  const revenue = restOrders.reduce((s, o) => s + o.totalAmountPaise, 0);
  const pending = restOrders.filter((o) => o.status === "CONFIRMED" || o.status === "PLACED");
  const preparing = restOrders.filter((o) => o.status === "PREPARING");
  const ready = restOrders.filter((o) => o.status === "READY_FOR_PICKUP");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#231410]">
            {activeRestaurant?.name ?? "Kitchen Dashboard"}
          </h1>
          <p className="mt-1 text-sm text-[#6C5249]">
            Live kitchen command center · {activeRestaurant?.address ?? "Connected to Tomato Live"}
          </p>
        </div>
        <Link to="/restaurant/orders">
          <Button>
            Open Order Board <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Today's Orders" value={restOrders.length} delta="+14% vs yesterday" icon={<ShoppingBag className="h-5 w-5" />} accent="orange" />
        <MetricCard label="Order Revenue" value={formatINR(revenue)} delta="Gross confirmed" icon={<IndianRupee className="h-5 w-5" />} accent="emerald" />
        <MetricCard label="Active in Kitchen" value={pending.length + preparing.length} delta={`${ready.length} ready for pickup`} icon={<ChefHat className="h-5 w-5" />} accent="tomato" />
        <MetricCard label="Avg Prep Time" value="14 min" delta="Within 18 min SLA" icon={<Clock className="h-5 w-5" />} accent="brown" />
      </div>

      {/* Priority Action Queue */}
      <Card className="p-5">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-[#231410]">
              Action Required Now
            </h2>
            <p className="text-xs text-[#6C5249]">
              Move accepted orders into preparation and mark ready for instant rider dispatch
            </p>
          </div>
          <Link to="/restaurant/orders" className="text-xs font-bold text-[#E76814] hover:underline">
            View all →
          </Link>
        </div>
        <div className="divide-y divide-[#E5DEC9]">
          {restOrders.slice(0, 4).map((ord) => (
            <div key={ord.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3.5">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-display text-sm font-extrabold text-[#231410]">{ord.code}</span>
                  <OrderStatusBadge status={ord.status} />
                  <span className="text-xs font-semibold text-[#714236]">{formatINR(ord.totalAmountPaise)}</span>
                </div>
                <p className="mt-1 text-xs text-[#6C5249]">
                  {ord.items.map((i) => `${i.quantity}× ${i.itemName}`).join(" · ")}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {ord.status === "CONFIRMED" && (
                  <Button size="sm" onClick={() => transitionOrder(ord.id, "PREPARING", "RESTAURANT", "Kitchen started cooking")}>
                    Start Preparing
                  </Button>
                )}
                {ord.status === "PREPARING" && (
                  <Button size="sm" onClick={() => transitionOrder(ord.id, "READY_FOR_PICKUP", "RESTAURANT", "Food packed & queued for dispatch")}>
                    <CheckCircle2 className="h-3.5 w-3.5" /> Mark Ready for Pickup
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <RevenueChart />
        </div>
        <div className="lg:col-span-5">
          <StatusDistributionChart orders={restOrders} />
        </div>
      </div>

      <ActivityFeed events={activity} />
    </div>
  );
}
