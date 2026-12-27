import React from "react";
import { Link, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Clock, Flame, Minus, Plus, ShoppingBag, Star, Trash2, X } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { cn, formatINR } from "../../lib/utils";
import type { MenuItem, Restaurant } from "../../types";
import { Badge, Button } from "../ui";

export function VegIndicator({ isVeg }: { isVeg: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex h-4 w-4 items-center justify-center rounded-[4px] border-[1.5px] shrink-0",
        isVeg ? "border-emerald-600" : "border-[#891A10]"
      )}
      title={isVeg ? "Vegetarian" : "Non-Vegetarian"}
    >
      <span
        className={cn(
          "h-2 w-2 rounded-full",
          isVeg ? "bg-emerald-600" : "bg-[#891A10]"
        )}
      />
    </span>
  );
}

export function RestaurantCard({ restaurant }: { restaurant: Restaurant }) {
  return (
    <Link to={`/restaurants/${restaurant.id}`} className="group block h-full">
      <motion.article
        whileHover={{ y: -4 }}
        transition={{ type: "spring", stiffness: 320, damping: 24 }}
        className={cn(
          "flex h-full flex-col overflow-hidden rounded-2xl border border-[#E5DEC9] bg-white shadow-[var(--shadow-card)] transition-shadow duration-200 group-hover:shadow-[var(--shadow-card-hover)]",
          !restaurant.isOpen && "opacity-75"
        )}
      >
        <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#F3EFE4]">
          <img
            src={restaurant.coverImage}
            alt={restaurant.name}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#231410]/65 via-transparent to-transparent" />
          {restaurant.offerBadge && restaurant.isOpen && (
            <span className="absolute left-3 top-3 rounded-full bg-[#891A10] px-2.5 py-1 text-[10px] font-bold tracking-wider text-white shadow">
              {restaurant.offerBadge}
            </span>
          )}
          {!restaurant.isOpen && (
            <span className="absolute inset-0 flex items-center justify-center bg-[#231410]/55 text-xs font-bold uppercase tracking-widest text-white">
              Opens at 10:00 AM
            </span>
          )}
          <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between text-white">
            <span className="inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-0.5 text-xs font-bold text-[#231410]">
              <Clock className="h-3 w-3 text-[#E76814]" />
              {restaurant.deliveryMinutes} min
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#231410]/80 px-2.5 py-0.5 text-xs font-bold">
              <Star className="h-3 w-3 fill-[#DC8236] text-[#DC8236]" />
              {restaurant.rating.toFixed(1)}
            </span>
          </div>
        </div>
        <div className="flex flex-1 flex-col p-4">
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-display text-base font-bold text-[#231410] group-hover:text-[#E76814] transition-colors">
              {restaurant.name}
            </h3>
          </div>
          <p className="mt-1 text-xs text-[#6C5249] line-clamp-1">
            {restaurant.cuisines.join(" · ")}
          </p>
          <div className="mt-auto flex items-center justify-between border-t border-[#F3EFE4] pt-3 mt-3 text-[11px] font-medium text-[#714236]">
            <span>{formatINR(restaurant.costForTwoPaise)} for two</span>
            <span>Delivery {formatINR(restaurant.deliveryFeePaise)}</span>
          </div>
        </div>
      </motion.article>
    </Link>
  );
}

export function FoodItemCard({
  item,
  restaurant,
  quantityInCart = 0,
  onAdd,
  onIncrement,
  onDecrement,
}: {
  item: MenuItem;
  restaurant: Restaurant;
  quantityInCart?: number;
  onAdd: () => void;
  onIncrement: () => void;
  onDecrement: () => void;
}) {
  return (
    <div className="flex gap-4 rounded-2xl border border-[#E5DEC9] bg-white p-4 shadow-[var(--shadow-card)] transition hover:border-[#DC8236]/70">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <VegIndicator isVeg={item.isVeg} />
          {item.isBestseller && (
            <Badge tone="orange">
              <Flame className="h-3 w-3" /> Bestseller
            </Badge>
          )}
          {item.spiceLevel && <Badge tone="cream">{item.spiceLevel}</Badge>}
        </div>
        <h4 className="mt-2 font-display text-base font-bold text-[#231410]">{item.name}</h4>
        <p className="mt-1 font-display text-sm font-bold text-[#714236]">
          {formatINR(item.pricePaise)}
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-[#6C5249] line-clamp-2">
          {item.description}
        </p>
        {item.customizations && item.customizations.length > 0 && (
          <p className="mt-1.5 text-[11px] font-medium text-[#DC8236]">Customisable</p>
        )}
      </div>

      <div className="relative flex w-28 sm:w-32 shrink-0 flex-col items-center">
        <img
          src={item.image}
          alt={item.name}
          loading="lazy"
          className={cn(
            "h-24 w-28 sm:h-28 sm:w-32 rounded-xl object-cover bg-[#F3EFE4]",
            !item.isAvailable && "grayscale opacity-60"
          )}
        />
        <div className="-mt-4 z-10">
          {!item.isAvailable ? (
            <span className="rounded-lg border border-[#E5DEC9] bg-[#F3EFE4] px-3 py-1.5 text-[11px] font-bold text-[#714236]">
              Sold out
            </span>
          ) : quantityInCart > 0 ? (
            <div className="inline-flex items-center gap-2 rounded-xl bg-[#E76814] px-2 py-1 text-white shadow-md">
              <button
                type="button"
                onClick={onDecrement}
                className="rounded-lg p-1 hover:bg-white/20 cursor-pointer"
                aria-label="Decrease quantity"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[16px] text-center text-xs font-extrabold">
                {quantityInCart}
              </span>
              <button
                type="button"
                onClick={onIncrement}
                className="rounded-lg p-1 hover:bg-white/20 cursor-pointer"
                aria-label="Increase quantity"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={onAdd}
              disabled={!restaurant.isOpen}
              className="bg-white shadow-md font-bold text-[#E76814] border-[#E76814]/40 hover:bg-[#E76814] hover:text-white px-5"
            >
              ADD
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function CartDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { cart, cartSubtotalPaise, updateCartQuantity, removeFromCart, clearCart } = useApp();
  const navigate = useNavigate();

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-[#231410]/45 backdrop-blur-[2px]"
          />
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 28, stiffness: 260 }}
            className="relative z-10 flex h-full w-full max-w-md flex-col bg-[#FBF8F3] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#E5DEC9] bg-white px-5 py-4">
              <div className="flex items-center gap-2">
                <ShoppingBag className="h-5 w-5 text-[#E76814]" />
                <h2 className="font-display text-lg font-bold text-[#231410]">Your Cart</h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-[#714236] hover:bg-[#F3EFE4]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {cart.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 text-center">
                  <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F3EFE4] text-[#714236]">
                    <ShoppingBag className="h-7 w-7" />
                  </div>
                  <p className="font-display text-base font-bold text-[#231410]">
                    Your cart is empty
                  </p>
                  <p className="mt-1 text-xs text-[#6C5249]">
                    Add delicious dishes from a nearby kitchen.
                  </p>
                  <Button
                    className="mt-5"
                    onClick={() => {
                      onClose();
                      navigate("/restaurants");
                    }}
                  >
                    Browse Restaurants
                  </Button>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#714236]">
                      From <strong className="text-[#231410]">{cart[0].restaurantName}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={clearCart}
                      className="text-[#B8210F] font-semibold hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                  {cart.map((line) => {
                    const optsTotal = line.selectedOptions.reduce((s, o) => s + o.pricePaise, 0);
                    return (
                      <div
                        key={line.menuItem.id}
                        className="flex gap-3 rounded-2xl border border-[#E5DEC9] bg-white p-3"
                      >
                        <img
                          src={line.menuItem.image}
                          alt={line.menuItem.name}
                          className="h-16 w-16 rounded-xl object-cover shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-bold text-[#231410] truncate">
                              {line.menuItem.name}
                            </p>
                            <button
                              type="button"
                              onClick={() => removeFromCart(line.menuItem.id)}
                              className="text-[#714236]/50 hover:text-[#B8210F]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          {line.selectedOptions.length > 0 && (
                            <p className="text-[11px] text-[#6C5249] truncate">
                              + {line.selectedOptions.map((o) => o.label).join(", ")}
                            </p>
                          )}
                          <div className="mt-2 flex items-center justify-between">
                            <span className="text-sm font-bold text-[#714236]">
                              {formatINR((line.menuItem.pricePaise + optsTotal) * line.quantity)}
                            </span>
                            <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DEC9] bg-[#FBF8F3] px-1.5 py-0.5">
                              <button
                                type="button"
                                onClick={() => updateCartQuantity(line.menuItem.id, -1)}
                                className="p-0.5 text-[#714236] hover:text-[#E76814] cursor-pointer"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="w-4 text-center text-xs font-bold">
                                {line.quantity}
                              </span>
                              <button
                                type="button"
                                onClick={() => updateCartQuantity(line.menuItem.id, 1)}
                                className="p-0.5 text-[#714236] hover:text-[#E76814] cursor-pointer"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </>
              )}
            </div>

            {cart.length > 0 && (
              <div className="border-t border-[#E5DEC9] bg-white p-5 space-y-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-[#6C5249]">Subtotal</span>
                  <span className="font-display font-extrabold text-[#231410]">
                    {formatINR(cartSubtotalPaise)}
                  </span>
                </div>
                <Button
                  size="lg"
                  className="w-full"
                  onClick={() => {
                    onClose();
                    navigate("/checkout");
                  }}
                >
                  Proceed to Checkout
                </Button>
              </div>
            )}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
