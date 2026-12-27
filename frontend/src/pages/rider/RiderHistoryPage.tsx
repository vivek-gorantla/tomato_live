import React from "react";
import { CheckCircle2, IndianRupee } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { formatINR, formatRelativeMinutes } from "../../lib/utils";
import { OrdersListSkeleton } from "../../components/ui/PageSkeletons";
import { Badge, Card } from "../../components/ui";

export function RiderHistoryPage() {
  const { orders, riders, activeRiderId, isLoadingOrders } = useApp();

  if (isLoadingOrders) {
    return <OrdersListSkeleton />;
  }

  const rider = riders.find((r) => r.id === activeRiderId) ?? riders[0];
  const completed = orders.filter((o) => o.status === "DELIVERED");

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-extrabold text-[#231410]">Delivery History</h1>
        <p className="text-xs text-[#6C5249]">Completed trips & earnings summary</p>
      </div>

      <Card className="p-5 flex items-center justify-between bg-[#891A10] text-white border-transparent">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-white/75">
            Today's Earnings
          </p>
          <p className="mt-1 font-display text-3xl font-extrabold">
            {formatINR(rider?.todayEarningsPaise ?? 0)}
          </p>
        </div>
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15">
          <IndianRupee className="h-6 w-6" />
        </span>
      </Card>

      <div className="space-y-3">
        {completed.map((ord) => (
          <Card key={ord.id} className="p-4 flex items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-600 shrink-0" />
              <div>
                <p className="font-display text-sm font-bold text-[#231410]">
                  {ord.code} · {ord.restaurantName}
                </p>
                <p className="text-xs text-[#6C5249]">
                  {ord.deliveryAddress} · {formatRelativeMinutes(ord.updatedAt)}
                </p>
              </div>
            </div>
            <Badge tone="success">+₹85</Badge>
          </Card>
        ))}
      </div>
    </div>
  );
}
