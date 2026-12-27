import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CreditCard, MapPin, Minus, Plus, ShieldCheck, ShoppingBag, Smartphone, Trash2 } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { SAVED_ADDRESSES } from "../../data/mockData";
import { cn, formatINR } from "../../lib/utils";
import { PriceBreakdown } from "../../components/orders/OrderComponents";
import { Button, Card, EmptyState, Input } from "../../components/ui";

export function CheckoutPage() {
  const {
    cart,
    cartSubtotalPaise,
    restaurants,
    selectedAddressId,
    setSelectedAddressId,
    updateCartQuantity,
    removeFromCart,
    placeOrder,
  } = useApp();
  const navigate = useNavigate();
  const [paymentMethod, setPaymentMethod] = useState<"MOCK_UPI" | "MOCK_CARD">("MOCK_UPI");
  const [notes, setNotes] = useState("");
  const [placing, setPlacing] = useState(false);

  if (cart.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16">
        <EmptyState
          icon={<ShoppingBag className="h-6 w-6" />}
          title="Nothing in your cart yet"
          description="Explore kitchens near you and add your favorite dishes to check out."
          action={
            <Button onClick={() => navigate("/restaurants")}>Browse Restaurants</Button>
          }
        />
      </div>
    );
  }

  const restaurant = restaurants.find((r) => r.id === cart[0].restaurantId);
  const deliveryFee = restaurant?.deliveryFeePaise ?? 3500;
  const tax = Math.round(cartSubtotalPaise * 0.05);
  const discount = cartSubtotalPaise >= 50000 ? 12000 : 0;
  const total = Math.max(0, cartSubtotalPaise + deliveryFee + tax - discount);

  const handlePlaceOrder = async () => {
    setPlacing(true);
    try {
      const order = await placeOrder({
        addressId: selectedAddressId,
        paymentMethod,
        notes: notes.trim() || undefined,
      });
      if (order) navigate(`/track/${order.id}`);
    } finally {
      setPlacing(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 pb-24">
      {/* Progress steps */}
      <div className="mb-8 flex items-center gap-3 text-xs font-bold">
        <span className="rounded-full bg-[#E76814] px-3 py-1 text-white">1. Cart</span>
        <span className="h-0.5 w-8 bg-[#E76814]" />
        <span className="rounded-full bg-[#E76814] px-3 py-1 text-white">2. Address & Pay</span>
        <span className="h-0.5 w-8 bg-[#D8D4BC]" />
        <span className="rounded-full bg-[#F3EFE4] px-3 py-1 text-[#714236]">3. Live Tracking</span>
      </div>

      <h1 className="font-display text-3xl font-extrabold text-[#231410]">Checkout</h1>
      <p className="mt-1 text-sm text-[#6C5249]">
        Ordering from <strong className="text-[#231410]">{cart[0].restaurantName}</strong>
      </p>

      <div className="mt-7 grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="lg:col-span-7 space-y-6">
          {/* Items */}
          <Card className="p-5">
            <h2 className="font-display text-base font-bold text-[#231410] mb-4">Your Items</h2>
            <div className="space-y-4">
              {cart.map((line) => {
                const optsTotal = line.selectedOptions.reduce((s, o) => s + o.pricePaise, 0);
                return (
                  <div key={line.menuItem.id} className="flex items-center gap-3.5">
                    <img
                      src={line.menuItem.image}
                      alt={line.menuItem.name}
                      className="h-16 w-16 rounded-xl object-cover shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-display text-sm font-bold text-[#231410] truncate">
                        {line.menuItem.name}
                      </p>
                      {line.selectedOptions.length > 0 && (
                        <p className="text-xs text-[#6C5249] truncate">
                          + {line.selectedOptions.map((o) => o.label).join(", ")}
                        </p>
                      )}
                      <p className="mt-1 text-xs font-bold text-[#714236]">
                        {formatINR((line.menuItem.pricePaise + optsTotal) * line.quantity)}
                      </p>
                    </div>
                    <div className="inline-flex items-center gap-2 rounded-xl border border-[#E5DEC9] bg-[#FBF8F3] px-2 py-1">
                      <button
                        type="button"
                        onClick={() => updateCartQuantity(line.menuItem.id, -1)}
                        className="p-1 text-[#714236] hover:text-[#E76814] cursor-pointer"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="w-4 text-center text-xs font-extrabold">{line.quantity}</span>
                      <button
                        type="button"
                        onClick={() => updateCartQuantity(line.menuItem.id, 1)}
                        className="p-1 text-[#714236] hover:text-[#E76814] cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeFromCart(line.menuItem.id)}
                      className="p-1.5 text-[#714236]/50 hover:text-[#B8210F] cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="mt-5">
              <Input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Kitchen or delivery note (e.g., less spicy, leave at gate)..."
              />
            </div>
          </Card>

          {/* Delivery Address */}
          <Card className="p-5">
            <h2 className="font-display text-base font-bold text-[#231410] mb-4 inline-flex items-center gap-2">
              <MapPin className="h-4 w-4 text-[#E76814]" /> Delivery Address
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {SAVED_ADDRESSES.map((addr) => {
                const active = addr.id === selectedAddressId;
                return (
                  <button
                    key={addr.id}
                    type="button"
                    onClick={() => setSelectedAddressId(addr.id)}
                    className={cn(
                      "rounded-2xl border p-4 text-left transition cursor-pointer",
                      active
                        ? "border-[#E76814] bg-[#E76814]/8 ring-2 ring-[#E76814]/20"
                        : "border-[#E5DEC9] bg-white hover:border-[#DC8236]"
                    )}
                  >
                    <p className="font-display text-sm font-bold text-[#231410]">{addr.label}</p>
                    <p className="mt-1 text-xs text-[#6C5249]">{addr.address}</p>
                  </button>
                );
              })}
            </div>
          </Card>

          {/* Payment Method (mirrors backend MOCK provider support) */}
          <Card className="p-5">
            <h2 className="font-display text-base font-bold text-[#231410] mb-1">
              Payment Method
            </h2>
            <p className="text-xs text-[#6C5249] mb-4">
              Simulated signed webhook confirmation (matches backend mock payment flow).
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {[
                {
                  id: "MOCK_UPI" as const,
                  label: "Mock UPI Instant",
                  sub: "Fastest demo confirmation",
                  icon: <Smartphone className="h-5 w-5" />,
                },
                {
                  id: "MOCK_CARD" as const,
                  label: "Mock Credit / Debit Card",
                  sub: "HMAC-SHA256 webhook verified",
                  icon: <CreditCard className="h-5 w-5" />,
                },
              ].map((m) => {
                const active = paymentMethod === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPaymentMethod(m.id)}
                    className={cn(
                      "flex items-center gap-3 rounded-2xl border p-4 text-left transition cursor-pointer",
                      active
                        ? "border-[#E76814] bg-[#E76814]/8 ring-2 ring-[#E76814]/20"
                        : "border-[#E5DEC9] hover:border-[#DC8236]"
                    )}
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F3EFE4] text-[#714236]">
                      {m.icon}
                    </span>
                    <div>
                      <p className="font-display text-sm font-bold text-[#231410]">{m.label}</p>
                      <p className="text-[11px] text-[#6C5249]">{m.sub}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </Card>
        </div>

        {/* Summary */}
        <aside className="lg:col-span-5">
          <Card className="sticky top-24 p-6">
            <h2 className="font-display text-lg font-bold text-[#231410] mb-4">
              Order Summary
            </h2>
            <PriceBreakdown
              subtotalPaise={cartSubtotalPaise}
              deliveryFeePaise={deliveryFee}
              taxPaise={tax}
              discountPaise={discount}
              totalPaise={total}
            />
            <Button
              size="lg"
              className="mt-6 w-full"
              disabled={placing}
              onClick={handlePlaceOrder}
            >
              {placing ? "Confirming payment..." : `Place Order · ${formatINR(total)}`}
            </Button>
            <p className="mt-3 flex items-center justify-center gap-1.5 text-[11px] font-medium text-[#714236]">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Protected by idempotency key & signed webhook gate
            </p>
            <Link
              to={`/restaurants/${cart[0].restaurantId}`}
              className="mt-3 block text-center text-xs font-semibold text-[#E76814] hover:underline"
            >
              + Add more items
            </Link>
          </Card>
        </aside>
      </div>
    </div>
  );
}
