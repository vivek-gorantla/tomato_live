import React from "react";
import { Activity, Clock, ShieldCheck, TrendingUp } from "lucide-react";
import { useApp } from "../../context/AppContext";
import {
  DelayBreakdownChart,
  OrderVolumeChart,
  RevenueChart,
  StatusDistributionChart,
} from "../../components/analytics/AnalyticsCharts";
import { KpiGridSkeleton } from "../../components/ui/PageSkeletons";
import { MetricCard } from "../../components/ui";

export function AdminAnalyticsPage() {
  const { orders, riders, isLoadingOrders } = useApp();
  if (isLoadingOrders) {
    return (
      <div className="space-y-6">
        <KpiGridSkeleton />
      </div>
    );
  }
  const utilization = Math.round(
    (riders.filter((r) => r.status === "ON_DELIVERY").length /
      Math.max(1, riders.filter((r) => r.status !== "OFFLINE").length)) *
      100
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#231410]">
          Operations Analytics
        </h1>
        <p className="mt-1 text-sm text-[#6C5249]">
          Order volume, delivery SLA metrics, rider utilization & AI delay classification.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <MetricCard label="Avg Delivery Time" value="23 min" delta="−2.1 min vs last week" icon={<Clock className="h-5 w-5" />} accent="orange" />
        <MetricCard label="Rider Utilization" value={`${utilization}%`} delta="Optimal range 50–80%" icon={<Activity className="h-5 w-5" />} accent="emerald" />
        <MetricCard label="Double Assignments" value={0} delta="Lock + CAS enforced" icon={<ShieldCheck className="h-5 w-5" />} accent="tomato" />
        <MetricCard label="On-Time SLA" value="94.2%" delta="+1.8% improvement" icon={<TrendingUp className="h-5 w-5" />} accent="brown" />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <RevenueChart />
        <OrderVolumeChart />
        <DelayBreakdownChart />
        <StatusDistributionChart orders={orders} />
      </div>
    </div>
  );
}
