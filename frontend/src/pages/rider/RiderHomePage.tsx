import React from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Bike, HeartPulse, IndianRupee, LocateFixed, PackageCheck, Power, RefreshCw, Star } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { cn, formatINR } from "../../lib/utils";
import { DeliveryOfferCard, OrderStatusBadge } from "../../components/orders/OrderComponents";
import { RiderHomeSkeleton } from "../../components/ui/PageSkeletons";
import { Badge, Button, Card, EmptyState } from "../../components/ui";

export function RiderHomePage() {
  const {
    riders,
    offers,
    orders,
    activeRiderId,
    toggleRiderOnline,
    acceptOffer,
    rejectOffer,
    sendRiderHeartbeat,
    sendRiderLocationPing,
    refreshLiveData,
    isSyncing,
    isLoadingOrders,
    dataMode,
    setConnectionModalOpen,
  } = useApp();
  const navigate = useNavigate();

  if (isLoadingOrders) {
    return <RiderHomeSkeleton />;
  }

  const rider = riders.find((r) => r.id === activeRiderId) ?? riders[0];
  if (!rider) {
    return (
      <EmptyState
        icon={<Bike className="h-6 w-6" />}
        title="Connect a rider account"
        description={
          dataMode === "live"
            ? "Start a 1-Click Live Sandbox or sign in with a Rider account to receive live dispatch offers."
            : "No rider profile loaded."
        }
        action={
          <Button onClick={() => setConnectionModalOpen(true)}>
            Connect / Start Live Sandbox
          </Button>
        }
      />
    );
  }
  const pendingOffers = offers.filter((o) => o.riderId === rider.id && o.status === "PENDING");
  const activeOrder = orders.find((o) => o.riderId === rider.id && o.status !== "DELIVERED");
  const isOnline = rider.status !== "OFFLINE";

  return (
    <div className="space-y-5">
      {/* Rider Availability Hero Card */}
      <div className="rounded-3xl border border-[#E5DEC9] bg-white p-5 shadow-[var(--shadow-card)]">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <span className="flex h-13 w-13 items-center justify-center rounded-2xl bg-[#E76814] font-display text-lg font-extrabold text-white">
              {rider.avatarInitials}
            </span>
            <div>
              <h1 className="font-display text-xl font-extrabold text-[#231410]">{rider.name}</h1>
              <p className="text-xs text-[#6C5249] inline-flex items-center gap-1.5">
                {rider.vehicleModel} · <Star className="h-3 w-3 fill-[#DC8236] text-[#DC8236]" /> {rider.rating}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => toggleRiderOnline(rider.id)}
            className={cn(
              "inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-xs font-extrabold transition shadow-sm cursor-pointer",
              isOnline
                ? "bg-emerald-600 text-white hover:bg-emerald-700"
                : "bg-[#F3EFE4] text-[#714236] hover:bg-[#D8D4BC]"
            )}
          >
            <Power className="h-4 w-4" />
            {isOnline ? (rider.status === "ON_DELIVERY" ? "On Delivery" : "Online") : "Offline"}
          </button>
        </div>

        <div className="mt-5 grid grid-cols-3 gap-3">
          <div className="rounded-2xl bg-[#FBF8F3] p-3 text-center">
            <PackageCheck className="mx-auto h-4 w-4 text-[#E76814]" />
            <p className="mt-1 font-display text-lg font-extrabold text-[#231410]">
              {rider.todayDeliveries}
            </p>
            <p className="text-[10px] font-semibold uppercase text-[#6C5249]">Deliveries</p>
          </div>
          <div className="rounded-2xl bg-[#FBF8F3] p-3 text-center">
            <IndianRupee className="mx-auto h-4 w-4 text-emerald-700" />
            <p className="mt-1 font-display text-lg font-extrabold text-[#231410]">
              {formatINR(rider.todayEarningsPaise)}
            </p>
            <p className="text-[10px] font-semibold uppercase text-[#6C5249]">Today</p>
          </div>
          <div className="rounded-2xl bg-[#FBF8F3] p-3 text-center">
            <Bike className="mx-auto h-4 w-4 text-[#891A10]" />
            <p className="mt-1 font-display text-lg font-extrabold text-[#231410]">
              {rider.activeOrderIds.length}/{rider.capacity}
            </p>
            <p className="text-[10px] font-semibold uppercase text-[#6C5249]">Capacity</p>
          </div>
        </div>
      </div>

      {/* Quick Rider Controls */}
      <div className="grid grid-cols-3 gap-2.5">
        <Button
          size="sm"
          variant="outline"
          disabled={isSyncing}
          onClick={() => void refreshLiveData()}
          className="h-10"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", isSyncing && "animate-spin")} />
          Refresh Offers
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void sendRiderHeartbeat()}
          className="h-10"
        >
          <HeartPulse className="h-3.5 w-3.5 text-emerald-600" />
          Heartbeat
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void sendRiderLocationPing(rider.id, rider.location, 0)
          }
          className="h-10"
        >
          <LocateFixed className="h-3.5 w-3.5 text-[#E76814]" />
          Ping GPS
        </Button>
      </div>

      {/* Active Delivery Banner */}
      {activeOrder && (
        <Card className="p-5 border-[#E76814] bg-[#E76814]/6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <Badge tone="orange">Active Delivery</Badge>
              <h2 className="mt-2 font-display text-lg font-extrabold text-[#231410]">
                {activeOrder.code} · {activeOrder.restaurantName}
              </h2>
              <p className="text-xs text-[#6C5249] mt-0.5">{activeOrder.deliveryAddress}</p>
            </div>
            <OrderStatusBadge status={activeOrder.status} />
          </div>
          <Button
            size="lg"
            className="mt-4 w-full"
            onClick={() => navigate("/rider/delivery")}
          >
            Open Navigation & Actions <ArrowRight className="h-4 w-4" />
          </Button>
        </Card>
      )}

      {/* Pending Dispatch Offers */}
      <section className="space-y-3">
        <h2 className="font-display text-lg font-bold text-[#231410]">
          Incoming Dispatch Offers
        </h2>
        {pendingOffers.length > 0 ? (
          pendingOffers.map((offer) => (
            <DeliveryOfferCard
              key={offer.id}
              offer={offer}
              onAccept={async (id) => {
                await acceptOffer(id);
                navigate("/rider/delivery");
              }}
              onReject={rejectOffer}
            />
          ))
        ) : (
          <EmptyState
            icon={<Bike className="h-6 w-6" />}
            title={isOnline ? "Waiting for nearby orders" : "You are offline"}
            description={
              isOnline
                ? "Your 5s GPS heartbeat is active. New offers within your zone will appear here with a 30s countdown."
                : "Go online to receive dispatch offers in your area."
            }
          />
        )}
      </section>
    </div>
  );
}
