import React, { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Clock, MapPin, ShoppingBag, Star } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { cn, formatINR } from "../../lib/utils";
import type { CustomizationOption, MenuItem } from "../../types";
import { FoodItemCard } from "../../components/food/FoodComponents";
import { RestaurantDetailSkeleton } from "../../components/ui/PageSkeletons";
import { Badge, Button, Card, Dialog, SearchInput } from "../../components/ui";

export function RestaurantDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const {
    restaurants,
    menuItems,
    cart,
    cartCount,
    cartSubtotalPaise,
    cartRestaurantId,
    addToCart,
    updateCartQuantity,
    isLoadingCatalog,
  } = useApp();

  const restaurant = restaurants.find((r) => r.id === id);
  const [menuSearch, setMenuSearch] = useState("");
  const [vegOnly, setVegOnly] = useState(false);
  const [customizing, setCustomizing] = useState<MenuItem | null>(null);
  const [selectedOpts, setSelectedOpts] = useState<string[]>([]);

  const items = useMemo(() => {
    if (!restaurant) return [];
    const q = menuSearch.trim().toLowerCase();
    return menuItems.filter((m) => {
      if (m.restaurantId !== restaurant.id) return false;
      if (vegOnly && !m.isVeg) return false;
      if (q && !m.name.toLowerCase().includes(q) && !m.description.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [menuItems, restaurant, menuSearch, vegOnly]);

  const categories = useMemo(
    () => Array.from(new Set(items.map((i) => i.category))),
    [items]
  );

  if (isLoadingCatalog && !restaurant) {
    return <RestaurantDetailSkeleton />;
  }

  if (!restaurant) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-20 text-center">
        <h1 className="font-display text-2xl font-bold text-[#231410]">Restaurant not found</h1>
        <Link to="/restaurants" className="mt-4 inline-block text-sm font-bold text-[#E76814]">
          ← Back to restaurants
        </Link>
      </div>
    );
  }

  const openAdd = (item: MenuItem) => {
    if (item.customizations && item.customizations.length > 0) {
      setCustomizing(item);
      setSelectedOpts([]);
    } else {
      addToCart(item, restaurant);
    }
  };

  const confirmCustomAdd = () => {
    if (!customizing) return;
    const chosen: CustomizationOption[] = (customizing.customizations ?? []).filter((o) =>
      selectedOpts.includes(o.id)
    );
    addToCart(customizing, restaurant, chosen);
    setCustomizing(null);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 pb-28">
      <Link
        to="/restaurants"
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-[#714236] hover:text-[#E76814]"
      >
        <ArrowLeft className="h-4 w-4" /> All Restaurants
      </Link>

      {/* Cover Header */}
      <div className="relative overflow-hidden rounded-3xl border border-[#E5DEC9] bg-white shadow-[var(--shadow-card)]">
        <div className="relative h-56 sm:h-72 overflow-hidden bg-[#F3EFE4]">
          <img
            src={restaurant.coverImage}
            alt={restaurant.name}
            className="h-full w-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#231410]/80 via-[#231410]/25 to-transparent" />
          <div className="absolute bottom-5 left-5 right-5 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 text-white">
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-2">
                {restaurant.offerBadge && (
                  <Badge className="bg-[#891A10] text-white border-transparent">
                    {restaurant.offerBadge}
                  </Badge>
                )}
                <Badge className="bg-white/20 text-white border-white/30 backdrop-blur-sm">
                  {restaurant.isOpen ? "Open Now" : "Closed"}
                </Badge>
              </div>
              <h1 className="font-display text-2xl sm:text-4xl font-extrabold">{restaurant.name}</h1>
              <p className="mt-1 text-sm text-white/85">{restaurant.tagline}</p>
            </div>
            <div className="flex items-center gap-4 rounded-2xl bg-white/15 px-4 py-2.5 backdrop-blur-md text-sm font-bold">
              <span className="inline-flex items-center gap-1">
                <Star className="h-4 w-4 fill-[#DC8236] text-[#DC8236]" />
                {restaurant.rating.toFixed(1)}
                <span className="text-xs font-normal text-white/80">
                  ({restaurant.ratingCount})
                </span>
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock className="h-4 w-4 text-[#DC8236]" /> {restaurant.deliveryMinutes}m
              </span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs font-semibold text-[#714236]">
          <span className="inline-flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5 text-[#E76814]" /> {restaurant.address} · {restaurant.distanceKm} km
          </span>
          <span>
            Hours: {restaurant.openHours} · Delivery {formatINR(restaurant.deliveryFeePaise)}
          </span>
        </div>
      </div>

      {/* Menu Grid + Sticky Cart */}
      <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="lg:col-span-8 space-y-8">
          <div className="flex flex-col sm:flex-row gap-3">
            <SearchInput
              value={menuSearch}
              onChange={setMenuSearch}
              placeholder="Search dishes in menu..."
              className="flex-1"
            />
            <button
              type="button"
              onClick={() => setVegOnly((v) => !v)}
              className={cn(
                "rounded-xl border px-4 h-10 text-xs font-bold transition cursor-pointer shrink-0",
                vegOnly
                  ? "border-emerald-600 bg-emerald-600 text-white"
                  : "border-[#E5DEC9] bg-white text-[#714236] hover:border-emerald-600"
              )}
            >
              Veg Only
            </button>
          </div>

          {categories.map((cat) => (
            <section key={cat}>
              <h2 className="font-display text-xl font-extrabold text-[#231410] mb-4">{cat}</h2>
              <div className="space-y-4">
                {items
                  .filter((i) => i.category === cat)
                  .map((item) => {
                    const qty =
                      cart.find((c) => c.menuItem.id === item.id)?.quantity ?? 0;
                    return (
                      <FoodItemCard
                        key={item.id}
                        item={item}
                        restaurant={restaurant}
                        quantityInCart={qty}
                        onAdd={() => openAdd(item)}
                        onIncrement={() => updateCartQuantity(item.id, 1)}
                        onDecrement={() => updateCartQuantity(item.id, -1)}
                      />
                    );
                  })}
              </div>
            </section>
          ))}
        </div>

        {/* Sticky Cart Summary */}
        <aside className="hidden lg:block lg:col-span-4">
          <Card className="sticky top-24 p-5">
            <div className="flex items-center justify-between border-b border-[#E5DEC9] pb-3">
              <h3 className="font-display text-base font-bold text-[#231410] inline-flex items-center gap-2">
                <ShoppingBag className="h-4 w-4 text-[#E76814]" /> Your Order
              </h3>
              <Badge tone="cream">{cartCount} items</Badge>
            </div>
            {cart.length === 0 ? (
              <p className="py-10 text-center text-xs text-[#6C5249]">
                Add dishes from the menu to start your order.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {cartRestaurantId !== restaurant.id && (
                  <p className="rounded-xl bg-amber-50 p-2.5 text-[11px] font-medium text-amber-800">
                    Cart currently holds items from <strong>{cart[0].restaurantName}</strong>.
                  </p>
                )}
                {cart.map((c) => (
                  <div key={c.menuItem.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-semibold text-[#231410]">
                      {c.quantity}× {c.menuItem.name}
                    </span>
                    <span className="font-bold text-[#714236] shrink-0">
                      {formatINR(
                        (c.menuItem.pricePaise +
                          c.selectedOptions.reduce((s, o) => s + o.pricePaise, 0)) *
                          c.quantity
                      )}
                    </span>
                  </div>
                ))}
                <div className="border-t border-[#E5DEC9] pt-3 flex justify-between font-display text-base font-extrabold">
                  <span>Subtotal</span>
                  <span>{formatINR(cartSubtotalPaise)}</span>
                </div>
                <Button className="w-full" size="lg" onClick={() => navigate("/checkout")}>
                  Go to Checkout
                </Button>
              </div>
            )}
          </Card>
        </aside>
      </div>

      {/* Item Customization Dialog */}
      <Dialog
        open={Boolean(customizing)}
        onClose={() => setCustomizing(null)}
        title={customizing?.name ?? ""}
        subtitle="Customise your dish with optional add-ons"
      >
        {customizing && (
          <div className="space-y-4">
            <img
              src={customizing.image}
              alt={customizing.name}
              className="h-40 w-full rounded-xl object-cover"
            />
            <p className="text-sm text-[#6C5249]">{customizing.description}</p>
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-[#714236]">
                Optional Add-ons
              </p>
              {customizing.customizations?.map((opt) => {
                const checked = selectedOpts.includes(opt.id);
                return (
                  <label
                    key={opt.id}
                    className={cn(
                      "flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm cursor-pointer transition",
                      checked
                        ? "border-[#E76814] bg-[#E76814]/8"
                        : "border-[#E5DEC9] hover:border-[#DC8236]"
                    )}
                  >
                    <span className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedOpts((prev) =>
                            prev.includes(opt.id)
                              ? prev.filter((id) => id !== opt.id)
                              : [...prev, opt.id]
                          )
                        }
                        className="accent-[#E76814]"
                      />
                      <span className="font-medium text-[#231410]">{opt.label}</span>
                    </span>
                    <span className="font-semibold text-[#714236]">
                      +{formatINR(opt.pricePaise)}
                    </span>
                  </label>
                );
              })}
            </div>
            <Button size="lg" className="w-full" onClick={confirmCustomAdd}>
              Add to Cart ·{" "}
              {formatINR(
                customizing.pricePaise +
                  (customizing.customizations ?? [])
                    .filter((o) => selectedOpts.includes(o.id))
                    .reduce((s, o) => s + o.pricePaise, 0)
              )}
            </Button>
          </div>
        )}
      </Dialog>
    </div>
  );
}
