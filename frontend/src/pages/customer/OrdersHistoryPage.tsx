import React from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, Clock, Radio, ShoppingBag } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { formatINR, formatRelativeMinutes } from "../../lib/utils";
import { OrderStatusBadge } from "../../components/orders/OrderComponents";
import { OrdersListSkeleton } from "../../components/ui/PageSkeletons";
import { Button, Card, EmptyState } from "../../components/ui";

export function OrdersHistoryPage() {
  const { orders, isLoadingOrders, dataMode, setConnectionModalOpen } = useApp();
  const navigate = useNavigate();

  const active = orders.filter(
    (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED" && o.status !== "REJECTED"
  );
  const past = orders.filter(
    (o) => o.status === "DELIVERED" || o.status === "CANCELLED" || o.status === "REJECTED"
  );

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 pb-24">
      <h1 className="font-display text-3xl font-extrabold text-[#231410]">Your Orders</h1>
      <p className="mt-1 text-sm text-[#6C5249]">
        Track live deliveries or revisit past favorites.
      </p>

      {isLoadingOrders ? (
        <div className="mt-8">
          <OrdersListSkeleton />
        </div>
      ) : orders.length === 0 ? (
        <div className="mt-10">
          <EmptyState
            icon={<ShoppingBag className="h-6 w-6" />}
            title="No orders yet"
            description={
              dataMode === "live"
                ? "Sign in or start a 1-Click Live Sandbox, then place an order to see it here."
                : "Your orders will appear here once you place one."
            }
            action={
              <div className="flex flex-wrap justify-center gap-2.5">
                {dataMode === "live" && (
                  <Button variant="outline" onClick={() => setConnectionModalOpen(true)}>
                    Connect / Sign In
                  </Button>
                )}
                <Button onClick={() => navigate("/restaurants")}>Explore Kitchens</Button>
              </div>
            }
          />
        </div>
      ) : (
        <div className="mt-8 space-y-10">
          {active.length > 0 && (
            <section>
              <h2 className="mb-4 font-display text-lg font-bold text-[#231410] inline-flex items-center gap-2">
                <Radio className="h-4 w-4 text-[#B8210F] animate-pulse" /> Active Orders
              </h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {active.map((order) => (
                  <Card key={order.id} className="p-5 flex flex-col justify-between gap-4 border-[#E76814]/40">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-xs font-bold text-[#714236]">{order.code}</p>
                          <h3 className="font-display text-base font-bold text-[#231410]">
                            {order.restaurantName}
                          </h3>
                        </div>
                        <OrderStatusBadge status={order.status} />
                      </div>
                      <p className="mt-2 text-xs text-[#6C5249]">
                        {order.items.map((i) => `${i.quantity}× ${i.itemName}`).join(", ")}
                      </p>
                    </div>
                    <div className="flex items-center justify-between border-t border-[#E5DEC9] pt-3">
                      <div className="text-xs">
                        <span className="font-display text-sm font-extrabold text-[#231410]">
                          {formatINR(order.totalAmountPaise)}
                        </span>
                        {order.etaMinutes !== null && (
                          <span className="ml-2 inline-flex items-center gap-1 font-semibold text-[#E76814]">
                            <Clock className="h-3 w-3" /> {order.etaMinutes} min
                          </span>
                        )}
                      </div>
                      <Button size="sm" onClick={() => navigate(`/track/${order.id}`)}>
                        Track Live <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            </section>
          )}

          {past.length > 0 && (
            <section>
              <h2 className="mb-4 font-display text-lg font-bold text-[#231410]">Past Orders</h2>
              <div className="space-y-3">
                {past.map((order) => (
                  <Card key={order.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-display text-sm font-bold text-[#231410]">
                          {order.restaurantName}
                        </span>
                        <OrderStatusBadge status={order.status} />
                      </div>
                      <p className="mt-0.5 text-xs text-[#6C5249]">
                        {order.code} · {formatRelativeMinutes(order.createdAt)} ·{" "}
                        {order.items.map((i) => `${i.quantity}× ${i.itemName}`).join(", ")}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-display text-sm font-bold text-[#231410]">
                        {formatINR(order.totalAmountPaise)}
                      </span>
                      <Link
                        to={`/track/${order.id}`}
                        className="text-xs font-bold text-[#E76814] hover:underline"
                      >
                        Details
                      </Link>
                    </div>
                  </Card>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
