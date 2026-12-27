import React, { useState } from "react";
import { CheckCircle2, ChefHat, ClipboardList, Radio, XCircle } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { cn, formatINR, formatRelativeMinutes } from "../../lib/utils";
import type { OrderStatus } from "../../types";
import { OrderStatusBadge } from "../../components/orders/OrderComponents";
import { OrderBoardSkeleton } from "../../components/ui/PageSkeletons";
import { Badge, Button, Card, EmptyState } from "../../components/ui";

type TabKey = "ALL" | "INCOMING" | "PREPARING" | "READY" | "COMPLETED";

export function RestaurantOrdersPage() {
  const { orders, activeRestaurantId, transitionOrder, isLoadingOrders } = useApp();
  const [tab, setTab] = useState<TabKey>("ALL");

  const restOrders = orders.filter((o) => o.restaurantId === activeRestaurantId);
  const filtered = restOrders.filter((o) => {
    if (tab === "INCOMING") return o.status === "PLACED" || o.status === "CONFIRMED";
    if (tab === "PREPARING") return o.status === "PREPARING";
    if (tab === "READY") return o.status === "READY_FOR_PICKUP";
    if (tab === "COMPLETED")
      return o.status === "OUT_FOR_DELIVERY" || o.status === "DELIVERED" || o.status === "CANCELLED" || o.status === "REJECTED";
    return true;
  });

  const tabs: Array<{ id: TabKey; label: string; count: number }> = [
    { id: "ALL", label: "All Orders", count: restOrders.length },
    { id: "INCOMING", label: "Accepted / New", count: restOrders.filter((o) => o.status === "PLACED" || o.status === "CONFIRMED").length },
    { id: "PREPARING", label: "Preparing", count: restOrders.filter((o) => o.status === "PREPARING").length },
    { id: "READY", label: "Ready for Pickup", count: restOrders.filter((o) => o.status === "READY_FOR_PICKUP").length },
    { id: "COMPLETED", label: "Dispatched / Done", count: restOrders.filter((o) => ["OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED", "REJECTED"].includes(o.status)).length },
  ];

  const handleAction = (orderId: string, status: OrderStatus, note: string) => {
    transitionOrder(orderId, status, "RESTAURANT", note);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#231410]">
          Order Management
        </h1>
        <p className="mt-1 text-sm text-[#6C5249]">
          Clear separation between cooking (<strong className="text-[#231410]">Preparing</strong>) and rider handoff (<strong className="text-[#891A10]">Ready for Pickup</strong> triggers async dispatch).
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                "inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-bold transition cursor-pointer",
                active
                  ? "border-[#E76814] bg-[#E76814] text-white shadow-sm"
                  : "border-[#E5DEC9] bg-white text-[#714236] hover:border-[#E76814]"
              )}
            >
              {t.label}
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px]",
                  active ? "bg-white/25 text-white" : "bg-[#F3EFE4] text-[#714236]"
                )}
              >
                {t.count}
              </span>
            </button>
          );
        })}
      </div>

      {isLoadingOrders ? (
        <OrderBoardSkeleton />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<ClipboardList className="h-6 w-6" />}
          title="No orders in this queue"
          description="Incoming and active orders for this stage will appear here automatically."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filtered.map((order) => (
            <Card key={order.id} className={cn("p-5 flex flex-col justify-between gap-4", order.status === "READY_FOR_PICKUP" && "border-[#891A10]/45")}>
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-display text-lg font-extrabold text-[#231410]">
                        {order.code}
                      </span>
                      <OrderStatusBadge status={order.status} />
                    </div>
                    <p className="mt-0.5 text-xs text-[#6C5249]">
                      {order.customerName} · {formatRelativeMinutes(order.createdAt)} ·{" "}
                      <span className="font-semibold text-[#231410]">{formatINR(order.totalAmountPaise)}</span>
                    </p>
                  </div>
                  <Badge tone={order.paymentStatus === "SUCCEEDED" ? "success" : "warning"}>
                    {order.paymentStatus === "SUCCEEDED" ? "Paid" : "Pending"}
                  </Badge>
                </div>

                <ul className="mt-4 space-y-1.5 rounded-xl bg-[#FBF8F3] p-3 text-xs">
                  {order.items.map((item) => (
                    <li key={item.menuItemId} className="flex justify-between font-medium text-[#231410]">
                      <span>{item.quantity}× {item.itemName}</span>
                      <span className="text-[#714236]">{formatINR(item.subtotalPaise)}</span>
                    </li>
                  ))}
                </ul>

                {order.status === "READY_FOR_PICKUP" && (
                  <p className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#891A10]/10 px-2.5 py-1 text-[11px] font-bold text-[#891A10]">
                    <Radio className="h-3.5 w-3.5 animate-pulse" />
                    Dispatch queue active — awaiting rider pickup
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-[#E5DEC9] pt-3">
                {order.status === "CONFIRMED" && (
                  <>
                    <Button size="md" className="flex-1" onClick={() => handleAction(order.id, "PREPARING", "Chef started preparing order")}>
                      <ChefHat className="h-4 w-4" /> Start Preparing
                    </Button>
                    <Button
                      size="md"
                      variant="outline"
                      onClick={() => handleAction(order.id, "READY_FOR_PICKUP", "Marked ready directly")}
                    >
                      Mark Ready
                    </Button>
                    <Button
                      size="md"
                      variant="ghost"
                      className="text-[#B8210F]"
                      onClick={() => handleAction(order.id, "CANCELLED", "Cancelled by restaurant")}
                    >
                      <XCircle className="h-4 w-4" />
                    </Button>
                  </>
                )}
                {order.status === "PREPARING" && (
                  <Button
                    size="md"
                    variant="danger"
                    className="flex-1 bg-[#891A10] hover:bg-[#6E140C]"
                    onClick={() => handleAction(order.id, "READY_FOR_PICKUP", "Order packed & ready for rider pickup")}
                  >
                    <CheckCircle2 className="h-4 w-4" /> Mark Ready for Pickup
                  </Button>
                )}
                {order.status === "READY_FOR_PICKUP" && (
                  <span className="text-xs font-semibold text-[#714236]">
                    Waiting for assigned rider to mark picked up.
                  </span>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
