import React from "react";
import { Radio } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { formatRelativeMinutes } from "../../lib/utils";
import type { DeliveryOfferStatus } from "../../types";
import { OrderStatusBadge } from "../../components/orders/OrderComponents";
import { DispatchMonitorSkeleton } from "../../components/ui/PageSkeletons";
import { Badge, Card } from "../../components/ui";

const OFFER_TONE: Record<DeliveryOfferStatus, "orange" | "success" | "danger" | "warning" | "neutral"> = {
  PENDING: "orange",
  ACCEPTED: "success",
  REJECTED: "danger",
  EXPIRED: "warning",
  CANCELLED: "neutral",
};

export function AdminDispatchPage() {
  const { orders, offers, riders, isLoadingOrders } = useApp();
  if (isLoadingOrders) {
    return <DispatchMonitorSkeleton />;
  }
  const waiting = orders.filter((o) => o.status === "READY_FOR_PICKUP" && !o.riderId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#231410]">
          Dispatch Monitoring
        </h1>
        <p className="mt-1 text-sm text-[#6C5249]">
          Real-time visibility into waiting orders, active 30s offers, expiries & redispatches.
        </p>
      </div>

      {/* Waiting Orders */}
      <Card className="p-5">
        <h2 className="font-display text-base font-bold text-[#231410] mb-3 inline-flex items-center gap-2">
          <Radio className="h-4 w-4 text-[#891A10] animate-pulse" /> Orders Waiting for Assignment ({waiting.length})
        </h2>
        {waiting.length === 0 ? (
          <p className="text-sm text-[#6C5249]">All ready orders have been assigned to riders.</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {waiting.map((ord) => (
              <div key={ord.id} className="rounded-xl border border-[#891A10]/30 bg-[#891A10]/5 p-4">
                <div className="flex items-center justify-between">
                  <span className="font-display text-sm font-extrabold text-[#231410]">{ord.code}</span>
                  <OrderStatusBadge status={ord.status} />
                </div>
                <p className="mt-1 text-xs font-semibold text-[#714236]">{ord.restaurantName}</p>
                <p className="text-xs text-[#6C5249] mt-0.5">{ord.deliveryAddress}</p>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Offer History Table */}
      <Card className="overflow-hidden">
        <div className="border-b border-[#E5DEC9] px-5 py-4">
          <h2 className="font-display text-base font-bold text-[#231410]">
            Delivery Offers & Redispatch Log
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#FBF8F3] text-[11px] font-bold uppercase tracking-wider text-[#714236]">
              <tr>
                <th className="px-5 py-3">Order</th>
                <th className="px-5 py-3">Rider</th>
                <th className="px-5 py-3">Kitchen</th>
                <th className="px-5 py-3">Distance</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5DEC9]">
              {offers.map((offer) => {
                const rider = riders.find((r) => r.id === offer.riderId);
                return (
                  <tr key={offer.id} className="hover:bg-[#FBF8F3]/70">
                    <td className="px-5 py-3.5 font-display font-bold text-[#231410]">{offer.orderCode}</td>
                    <td className="px-5 py-3.5 font-medium text-[#231410]">{rider?.name ?? offer.riderId}</td>
                    <td className="px-5 py-3.5 text-[#6C5249]">{offer.restaurantName}</td>
                    <td className="px-5 py-3.5 font-semibold text-[#714236]">{offer.distanceKm} km</td>
                    <td className="px-5 py-3.5">
                      <Badge tone={OFFER_TONE[offer.status]}>{offer.status}</Badge>
                    </td>
                    <td className="px-5 py-3.5 text-[#6C5249]">{formatRelativeMinutes(offer.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
