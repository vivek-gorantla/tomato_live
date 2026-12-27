import React, { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { SlidersHorizontal, UtensilsCrossed } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { FOOD_CATEGORIES } from "../../data/mockData";
import { cn } from "../../lib/utils";
import { RestaurantCard } from "../../components/food/FoodComponents";
import { RestaurantCardSkeletonGrid } from "../../components/ui/PageSkeletons";
import { EmptyState, SearchInput } from "../../components/ui";

type SortKey = "rating" | "fastest" | "price";

export function RestaurantsPage() {
  const { restaurants, menuItems, isLoadingCatalog } = useApp();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get("q") ?? "");
  const [selectedCat, setSelectedCat] = useState(params.get("cat") ?? "all");
  const [sortBy, setSortBy] = useState<SortKey>("rating");
  const [openOnly, setOpenOnly] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return restaurants
      .filter((r) => {
        if (openOnly && !r.isOpen) return false;
        if (selectedCat !== "all") {
          const catLabel = FOOD_CATEGORIES.find((c) => c.id === selectedCat)?.label.toLowerCase() ?? "";
          const hitsCuisine = r.cuisines.some(
            (c) => c.toLowerCase().includes(selectedCat) || catLabel.includes(c.toLowerCase())
          );
          if (!hitsCuisine) return false;
        }
        if (q) {
          const hitsRest =
            r.name.toLowerCase().includes(q) ||
            r.cuisines.some((c) => c.toLowerCase().includes(q));
          const hitsDish = menuItems.some(
            (m) => m.restaurantId === r.id && m.name.toLowerCase().includes(q)
          );
          return hitsRest || hitsDish;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "fastest") return a.deliveryMinutes - b.deliveryMinutes;
        if (sortBy === "price") return a.costForTwoPaise - b.costForTwoPaise;
        return b.rating - a.rating;
      });
  }, [restaurants, menuItems, search, selectedCat, sortBy, openOnly]);

  const handleCat = (id: string) => {
    setSelectedCat(id);
    const next = new URLSearchParams(params);
    if (id === "all") next.delete("cat");
    else next.set("cat", id);
    setParams(next, { replace: true });
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 pb-24">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="font-display text-3xl font-extrabold text-[#231410]">
            Discover Restaurants
          </h1>
          <p className="mt-1 text-sm text-[#6C5249]">
            {filtered.length} kitchen{filtered.length === 1 ? "" : "s"} delivering around Bengaluru
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search restaurants or dishes..."
            className="w-full sm:w-72"
          />
          <div className="inline-flex items-center gap-2 rounded-xl border border-[#E5DEC9] bg-white px-3 h-10 text-xs font-semibold text-[#714236]">
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#E76814]" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="bg-transparent font-semibold text-[#231410] focus:outline-none cursor-pointer"
            >
              <option value="rating">Top Rated</option>
              <option value="fastest">Fastest Delivery</option>
              <option value="price">Cost: Low to High</option>
            </select>
          </div>
        </div>
      </div>

      {/* Category & open filter pills */}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        {FOOD_CATEGORIES.map((cat) => {
          const active = selectedCat === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => handleCat(cat.id)}
              className={cn(
                "rounded-full border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer",
                active
                  ? "border-[#E76814] bg-[#E76814] text-white shadow-sm"
                  : "border-[#E5DEC9] bg-white text-[#714236] hover:border-[#E76814]"
              )}
            >
              {cat.label}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setOpenOnly((v) => !v)}
          className={cn(
            "ml-auto rounded-full border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer",
            openOnly
              ? "border-emerald-600 bg-emerald-600 text-white"
              : "border-[#E5DEC9] bg-white text-[#714236] hover:border-emerald-600"
          )}
        >
          Open Now Only
        </button>
      </div>

      {isLoadingCatalog ? (
        <div className="mt-8">
          <RestaurantCardSkeletonGrid count={6} />
        </div>
      ) : filtered.length === 0 ? (
        <div className="mt-10">
          <EmptyState
            icon={<UtensilsCrossed className="h-6 w-6" />}
            title="No matching kitchens"
            description="Try clearing your search or selecting a different cuisine filter."
            action={
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  handleCat("all");
                  setOpenOnly(false);
                }}
                className="text-sm font-bold text-[#E76814] hover:underline cursor-pointer"
              >
                Reset all filters
              </button>
            }
          />
        </div>
      ) : (
        <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((rest) => (
            <RestaurantCard key={rest.id} restaurant={rest} />
          ))}
        </div>
      )}
    </div>
  );
}
