import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Clock,
  Coffee,
  Flame,
  IceCreamCone,
  MapPin,
  Pizza,
  Radio,
  Salad,
  Sandwich,
  Search,
  ShieldCheck,
  Soup,
  Sparkles,
  Star,
  Utensils,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { FOOD_CATEGORIES } from "../../data/mockData";
import { formatINR } from "../../lib/utils";
import { RestaurantCard } from "../../components/food/FoodComponents";
import { DishCardSkeletonGrid, RestaurantCardSkeletonGrid } from "../../components/ui/PageSkeletons";
import { Badge, Button, Card } from "../../components/ui";

const CATEGORY_ICONS: Record<string, React.ReactNode> = {
  Utensils: <Utensils className="h-5 w-5" />,
  Flame: <Flame className="h-5 w-5" />,
  Pizza: <Pizza className="h-5 w-5" />,
  Salad: <Salad className="h-5 w-5" />,
  Sandwich: <Sandwich className="h-5 w-5" />,
  Coffee: <Coffee className="h-5 w-5" />,
  Soup: <Soup className="h-5 w-5" />,
  IceCreamCone: <IceCreamCone className="h-5 w-5" />,
};

export function HomePage() {
  const { restaurants, menuItems, orders, addToCart, isLoadingCatalog } = useApp();
  const [query, setQuery] = useState("");
  const navigate = useNavigate();

  const featured = restaurants.filter((r) => r.isFeatured);
  const recommended = menuItems.filter((m) => m.isBestseller).slice(0, 4);
  const activeOrder = orders.find((o) => o.status === "OUT_FOR_DELIVERY");

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    navigate(`/restaurants${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ""}`);
  };

  return (
    <div className="pb-16">
      {/* Hero */}
      <section className="relative overflow-hidden border-b border-[#E5DEC9] bg-[#FBF8F3]">
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-[#E76814]/12 blur-3xl" />
        <div className="pointer-events-none absolute -left-24 bottom-0 h-72 w-72 rounded-full bg-[#D8D4BC]/50 blur-3xl" />

        <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-10 px-4 py-12 sm:px-6 lg:grid-cols-12 lg:py-20">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55 }}
            className="lg:col-span-6"
          >
            <Badge tone="tomato" className="mb-4 px-3 py-1">
              <Radio className="h-3 w-3 animate-pulse" />
              Live GPS Dispatch · Bengaluru
            </Badge>
            <h1 className="font-display text-4xl font-extrabold leading-[1.08] tracking-tight text-[#231410] sm:text-5xl lg:text-6xl">
              Good food. <br />
              Great moments. <br />
              <span className="text-[#E76814]">Delivered live.</span>
            </h1>
            <p className="mt-5 max-w-lg text-base leading-relaxed text-[#6C5249]">
              Curated neighborhood kitchens, instant async rider assignment, and real-time map
              tracking with live ETA — built to feel effortless from first craving to final bite.
            </p>

            <form
              onSubmit={handleSearch}
              className="mt-7 flex flex-col sm:flex-row gap-2.5 rounded-2xl border border-[#E5DEC9] bg-white p-2 shadow-[var(--shadow-card)]"
            >
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#714236]" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search biryani, wood-fired pizza, ramen..."
                  className="h-11 w-full rounded-xl bg-transparent pl-9 pr-3 text-sm text-[#231410] placeholder:text-[#9A857C] focus:outline-none"
                />
              </div>
              <Button type="submit" size="lg" className="sm:px-7">
                Explore Food <ArrowRight className="h-4 w-4" />
              </Button>
            </form>

            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-semibold text-[#714236]">
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-4 w-4 text-[#E76814]" /> Avg 22 min delivery
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Star className="h-4 w-4 fill-[#DC8236] text-[#DC8236]" /> 4.8+ top kitchens
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-[#891A10]" /> Verified live tracking
              </span>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.6, delay: 0.1 }}
            className="relative lg:col-span-6"
          >
            <div className="relative overflow-hidden rounded-3xl border border-[#E5DEC9] shadow-[var(--shadow-floating)] aspect-[4/3]">
              <img
                src="https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=1400&q=85"
                alt="Curated artisan meal spread"
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#231410]/45 via-transparent to-transparent" />
            </div>

            {/* Floating Live ETA Card */}
            {activeOrder && (
              <Link to={`/track/${activeOrder.id}`}>
                <motion.div
                  animate={{ y: [0, -6, 0] }}
                  transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}
                  className="absolute -bottom-5 left-4 right-4 sm:right-auto sm:w-80 rounded-2xl border border-[#E5DEC9] bg-white/96 p-4 shadow-[var(--shadow-floating)] backdrop-blur-md hover:border-[#E76814] transition"
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#891A10]">
                      <span className="h-2 w-2 rounded-full bg-[#B8210F] animate-pulse" />
                      Order {activeOrder.code} Live
                    </span>
                    <span className="rounded-full bg-[#E76814] px-2.5 py-0.5 text-xs font-extrabold text-white">
                      {activeOrder.etaMinutes ?? 9} min
                    </span>
                  </div>
                  <p className="mt-1.5 font-display text-sm font-bold text-[#231410]">
                    {activeOrder.restaurantName}
                  </p>
                  <p className="mt-0.5 flex items-center gap-1 text-xs text-[#6C5249]">
                    <MapPin className="h-3 w-3 text-[#E76814]" /> Rider is {activeOrder.distanceRemainingKm ?? 1.9} km away · Tap to watch live
                  </p>
                </motion.div>
              </Link>
            )}

            {/* Floating rating badge */}
            <motion.div
              animate={{ y: [0, 5, 0] }}
              transition={{ duration: 4.6, repeat: Infinity, ease: "easeInOut" }}
              className="hidden sm:flex absolute -top-4 right-5 items-center gap-2 rounded-2xl border border-[#E5DEC9] bg-white px-4 py-2.5 shadow-[var(--shadow-card-hover)]"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#E76814]/15 text-[#E76814]">
                <Sparkles className="h-4 w-4" />
              </span>
              <div>
                <p className="font-display text-sm font-extrabold text-[#231410]">50,000+</p>
                <p className="text-[10px] font-semibold text-[#6C5249]">Daily city orders</p>
              </div>
            </motion.div>
          </motion.div>
        </div>
      </section>

      {/* Categories */}
      <section className="mx-auto max-w-7xl px-4 pt-16 sm:px-6">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-extrabold text-[#231410]">
              What are you craving?
            </h2>
            <p className="mt-1 text-sm text-[#6C5249]">Jump straight into your favorite flavor.</p>
          </div>
          <Link to="/restaurants" className="text-sm font-bold text-[#E76814] hover:underline inline-flex items-center gap-1">
            See all <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
          {FOOD_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => navigate(`/restaurants${cat.id === "all" ? "" : `?cat=${cat.id}`}`)}
              className="group flex flex-col items-center gap-2.5 rounded-2xl border border-[#E5DEC9] bg-white px-3 py-4 text-center shadow-[var(--shadow-card)] transition-all hover:-translate-y-1 hover:border-[#E76814] hover:shadow-[var(--shadow-card-hover)] cursor-pointer"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F3EFE4] text-[#714236] transition group-hover:bg-[#E76814] group-hover:text-white">
                {CATEGORY_ICONS[cat.icon]}
              </span>
              <span className="text-xs font-bold text-[#231410]">{cat.label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Featured Restaurants */}
      <section className="mx-auto max-w-7xl px-4 pt-16 sm:px-6">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-extrabold text-[#231410]">
              Featured Kitchens
            </h2>
            <p className="mt-1 text-sm text-[#6C5249]">Hand-picked spots with fast live dispatch.</p>
          </div>
          <Link to="/restaurants" className="text-sm font-bold text-[#E76814] hover:underline inline-flex items-center gap-1">
            Browse all <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
        <div className="mt-6">
          {isLoadingCatalog ? (
            <RestaurantCardSkeletonGrid count={4} colsClass="grid-cols-1 sm:grid-cols-2 lg:grid-cols-4" />
          ) : (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {featured.map((rest) => (
                <RestaurantCard key={rest.id} restaurant={rest} />
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Offers Banner */}
      <section className="mx-auto max-w-7xl px-4 pt-16 sm:px-6">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="relative overflow-hidden rounded-3xl bg-[#891A10] p-7 text-white shadow-[var(--shadow-card-hover)]">
            <div className="pointer-events-none absolute -right-10 -bottom-10 h-44 w-44 rounded-full bg-[#E76814]/40 blur-2xl" />
            <Badge className="bg-white/15 text-white border-white/25">Limited Time</Badge>
            <h3 className="mt-3 font-display text-2xl font-extrabold">Flat ₹120 Off</h3>
            <p className="mt-1 max-w-xs text-sm text-white/80">
              Automatically applied at checkout on orders above ₹500 from any featured kitchen.
            </p>
            <Button
              variant="secondary"
              className="mt-5 bg-white text-[#891A10] hover:bg-[#F3EFE4]"
              onClick={() => navigate("/restaurants")}
            >
              Order Now
            </Button>
          </div>
          <div className="relative overflow-hidden rounded-3xl border border-[#D8D4BC] bg-[#F3EFE4] p-7 text-[#231410]">
            <Badge tone="orange">Live Platform</Badge>
            <h3 className="mt-3 font-display text-2xl font-extrabold">Watch Every Turn</h3>
            <p className="mt-1 max-w-xs text-sm text-[#6C5249]">
              Try our interactive live map tracking, pulsing rider marker, ETA updates, and AI
              order assistant right now.
            </p>
            <Button
              variant="primary"
              className="mt-5"
              onClick={() =>
                navigate(activeOrder ? `/track/${activeOrder.id}` : "/orders")
              }
            >
              Open Live Tracker
            </Button>
          </div>
        </div>
      </section>

      {/* Recommended Dishes */}
      <section className="mx-auto max-w-7xl px-4 pt-16 sm:px-6">
        <h2 className="font-display text-2xl font-extrabold text-[#231410]">
          Recommended Dishes
        </h2>
        <p className="mt-1 text-sm text-[#6C5249]">Top-ordered favorites across the city today.</p>
        <div className="mt-6">
          {isLoadingCatalog ? (
            <DishCardSkeletonGrid count={4} />
          ) : (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {recommended.map((item) => {
                const rest = restaurants.find((r) => r.id === item.restaurantId);
                if (!rest) return null;
                return (
                  <Card key={item.id} className="overflow-hidden group">
                    <div className="relative h-40 overflow-hidden bg-[#F3EFE4]">
                      <img
                        src={item.image}
                        alt={item.name}
                        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                      />
                    </div>
                    <div className="p-4">
                      <p className="text-[11px] font-semibold text-[#714236]">{rest.name}</p>
                      <h4 className="mt-1 font-display text-sm font-bold text-[#231410] line-clamp-1">
                        {item.name}
                      </h4>
                      <div className="mt-3 flex items-center justify-between">
                        <span className="font-display text-sm font-extrabold text-[#231410]">
                          {formatINR(item.pricePaise)}
                        </span>
                        <Button
                          size="sm"
                          onClick={() => addToCart(item, rest)}
                        >
                          Add +
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* How Tomato Live Works */}
      <section className="mx-auto max-w-7xl px-4 pt-16 sm:px-6">
        <div className="text-center">
          <h2 className="font-display text-2xl font-extrabold text-[#231410]">
            How Tomato Live Works
          </h2>
          <p className="mt-1 text-sm text-[#6C5249]">
            Built for zero confusion, zero double-assigns, and hot food on time.
          </p>
        </div>
        <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-3">
          {[
            {
              step: "01",
              title: "Order & Verify",
              desc: "Idempotent checkout confirms your order instantly via signed payment verification.",
            },
            {
              step: "02",
              title: "Instant Smart Dispatch",
              desc: "As food is ready, our async queue pairs the nearest available rider with zero double-assigns.",
            },
            {
              step: "03",
              title: "Track Live to Your Door",
              desc: "Follow your rider on an interactive map with live GPS updates, ETA countdowns, and AI support.",
            },
          ].map((item) => (
            <Card key={item.step} className="p-6">
              <span className="font-display text-3xl font-extrabold text-[#E76814]/25">
                {item.step}
              </span>
              <h3 className="mt-2 font-display text-lg font-bold text-[#231410]">
                {item.title}
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#6C5249]">{item.desc}</p>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}
