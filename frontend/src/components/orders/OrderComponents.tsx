import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Check, Clock, MapPin, Navigation, Store, X } from "lucide-react";
import { cn, formatINR, formatTime } from "../../lib/utils";
import type { DeliveryOffer, Order, OrderStatus } from "../../types";
import { Badge, Button, Card } from "../ui";

const STATUS_STYLE: Record<OrderStatus, { label: string; tone: "orange" | "tomato" | "cream" | "success" | "warning" | "danger" }> = {
  PLACED: { label: "Placed", tone: "cream" },
  CONFIRMED: { label: "Accepted", tone: "orange" },
  PREPARING: { label: "Preparing", tone: "warning" },
  READY_FOR_PICKUP: { label: "Ready for Pickup", tone: "tomato" },
  OUT_FOR_DELIVERY: { label: "Out for Delivery", tone: "orange" },
  DELIVERED: { label: "Delivered", tone: "success" },
  CANCELLED: { label: "Cancelled", tone: "danger" },
  REJECTED: { label: "Rejected", tone: "danger" },
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const meta = STATUS_STYLE[status];
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

const STEPS: Array<{ status: OrderStatus; title: string; subtitle: string }> = [
  { status: "PLACED", title: "Order Placed", subtitle: "Received & queued safely" },
  { status: "CONFIRMED", title: "Payment Confirmed", subtitle: "Signed webhook verified" },
  { status: "PREPARING", title: "Kitchen Preparing", subtitle: "Chef cooking fresh" },
  { status: "READY_FOR_PICKUP", title: "Ready for Pickup", subtitle: "Rider dispatch triggered" },
  { status: "OUT_FOR_DELIVERY", title: "Out for Delivery", subtitle: "En route with live GPS" },
  { status: "DELIVERED", title: "Delivered", subtitle: "Enjoy your meal!" },
];

export function OrderTimeline({ order }: { order: Order }) {
  const currentIdx = STEPS.findIndex((s) => s.status === order.status);
  const timeByStatus = new Map(order.timeline.map((t) => [t.status, t]));

  return (
    <div className="space-y-4">
      {STEPS.map((step, idx) => {
        const entry = timeByStatus.get(step.status);
        const done = idx < currentIdx || order.status === "DELIVERED";
        const active = idx === currentIdx && order.status !== "DELIVERED";
        return (
          <div key={step.status} className="relative flex items-start gap-3.5">
            {idx < STEPS.length - 1 && (
              <span
                className={cn(
                  "absolute left-[13px] top-7 h-[calc(100%+4px)] w-0.5 rounded-full transition-colors",
                  done ? "bg-[#E76814]" : "bg-[#E5DEC9]"
                )}
              />
            )}
            <motion.span
              initial={false}
              animate={{
                scale: active ? [1, 1.12, 1] : 1,
                backgroundColor: done || active ? "#E76814" : "#F3EFE4",
              }}
              transition={{ duration: 0.4 }}
              className={cn(
                "relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2",
                done || active
                  ? "border-[#E76814] text-white"
                  : "border-[#D8D4BC] text-[#714236]/50"
              )}
            >
              {done ? <Check className="h-3.5 w-3.5" /> : <span className="h-2 w-2 rounded-full bg-current" />}
            </motion.span>
            <div className="min-w-0 flex-1 pb-1">
              <div className="flex items-center justify-between gap-2">
                <p
                  className={cn(
                    "text-sm font-bold",
                    done || active ? "text-[#231410]" : "text-[#9A857C]"
                  )}
                >
                  {step.title}
                </p>
                {entry && (
                  <span className="text-[11px] font-medium text-[#714236]">
                    {formatTime(entry.timestamp)}
                  </span>
                )}
              </div>
              <p className="text-xs text-[#6C5249]">{entry?.note ?? step.subtitle}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function PriceBreakdown({
  subtotalPaise,
  deliveryFeePaise,
  taxPaise,
  discountPaise,
  totalPaise,
}: {
  subtotalPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  discountPaise: number;
  totalPaise: number;
}) {
  return (
    <div className="space-y-2.5 text-sm">
      <div className="flex justify-between text-[#6C5249]">
        <span>Item subtotal</span>
        <span className="font-medium text-[#231410]">{formatINR(subtotalPaise)}</span>
      </div>
      <div className="flex justify-between text-[#6C5249]">
        <span>Delivery fee</span>
        <span className="font-medium text-[#231410]">{formatINR(deliveryFeePaise)}</span>
      </div>
      <div className="flex justify-between text-[#6C5249]">
        <span>Taxes & charges (5%)</span>
        <span className="font-medium text-[#231410]">{formatINR(taxPaise)}</span>
      </div>
      {discountPaise > 0 && (
        <div className="flex justify-between text-emerald-700 font-medium">
          <span>Promo discount</span>
          <span>− {formatINR(discountPaise)}</span>
        </div>
      )}
      <div className="border-t border-[#E5DEC9] pt-2.5 flex justify-between font-display text-base font-extrabold text-[#231410]">
        <span>Total</span>
        <span>{formatINR(totalPaise)}</span>
      </div>
    </div>
  );
}

export function DeliveryOfferCard({
  offer,
  onAccept,
  onReject,
}: {
  offer: DeliveryOffer;
  onAccept: (id: string) => void;
  onReject: (id: string) => void;
}) {
  const [secondsLeft, setSecondsLeft] = useState(30);

  useEffect(() => {
    const compute = () =>
      Math.max(0, Math.ceil((new Date(offer.expiresAt).getTime() - Date.now()) / 1000));
    setSecondsLeft(compute());
    const id = window.setInterval(() => setSecondsLeft(compute()), 500);
    return () => window.clearInterval(id);
  }, [offer.expiresAt]);

  const progress = Math.min(1, secondsLeft / 30);
  const r = 20;
  const circ = 2 * Math.PI * r;

  return (
    <motion.div
      initial={{ opacity: 0, y: 16, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      className="overflow-hidden rounded-2xl border-2 border-[#E76814] bg-white shadow-[var(--shadow-floating)]"
    >
      <div className="flex items-center justify-between bg-[#891A10] px-4 py-3 text-white">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-widest text-white/75">
            New Dispatch Offer · {offer.orderCode}
          </p>
          <p className="font-display text-lg font-extrabold">
            {formatINR(offer.payoutPaise)} payout
          </p>
        </div>
        <div className="relative flex h-12 w-12 items-center justify-center">
          <svg className="h-12 w-12 -rotate-90">
            <circle cx="24" cy="24" r={r} fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="4" />
            <circle
              cx="24"
              cy="24"
              r={r}
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="4"
              strokeDasharray={circ}
              strokeDashoffset={circ * (1 - progress)}
              strokeLinecap="round"
              className="transition-all duration-500"
            />
          </svg>
          <span className="absolute font-display text-xs font-extrabold">{secondsLeft}s</span>
        </div>
      </div>

      <div className="p-4 space-y-3">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#E76814]/15 text-[#E76814]">
            <Store className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-wide text-[#714236]">Pickup</p>
            <p className="text-sm font-bold text-[#231410]">{offer.restaurantName}</p>
            <p className="text-xs text-[#6C5249] truncate">{offer.restaurantAddress}</p>
          </div>
        </div>
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#891A10]/12 text-[#891A10]">
            <MapPin className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-wide text-[#714236]">Drop-off</p>
            <p className="text-sm font-semibold text-[#231410]">{offer.customerAddress}</p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-xl bg-[#FBF8F3] px-3 py-2 text-xs font-semibold text-[#714236]">
          <span className="inline-flex items-center gap-1">
            <Navigation className="h-3.5 w-3.5 text-[#E76814]" /> {offer.distanceKm} km
          </span>
          <span>•</span>
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3.5 w-3.5 text-[#E76814]" /> {offer.itemCount} items
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <Button
            variant="outline"
            size="lg"
            onClick={() => onReject(offer.id)}
            className="border-[#D8D4BC] text-[#714236]"
          >
            <X className="h-4 w-4" /> Decline
          </Button>
          <Button
            variant="primary"
            size="lg"
            onClick={() => onAccept(offer.id)}
            disabled={secondsLeft === 0}
          >
            <Check className="h-4 w-4" /> Accept
          </Button>
        </div>
      </div>
    </motion.div>
  );
}
