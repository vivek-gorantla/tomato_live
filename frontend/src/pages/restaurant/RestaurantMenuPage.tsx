import React, { useMemo, useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { cn, formatINR } from "../../lib/utils";
import type { MenuItem } from "../../types";
import { VegIndicator } from "../../components/food/FoodComponents";
import { MenuGridSkeleton } from "../../components/ui/PageSkeletons";
import { Badge, Button, Card, Dialog, Input, SearchInput } from "../../components/ui";

const DEFAULT_FOOD_IMG =
  "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80";

export function RestaurantMenuPage() {
  const {
    menuItems,
    activeRestaurantId,
    toggleMenuItemAvailability,
    saveMenuItem,
    isLoadingCatalog,
  } = useApp();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [editing, setEditing] = useState<MenuItem | "NEW" | null>(null);

  // Dialog form state
  const [name, setName] = useState("");
  const [cat, setCat] = useState("Signature Biryani");
  const [priceRupees, setPriceRupees] = useState("349");
  const [description, setDescription] = useState("");
  const [isVeg, setIsVeg] = useState(true);

  const restItems = menuItems.filter((m) => m.restaurantId === activeRestaurantId);
  const categories = useMemo(
    () => ["All", ...Array.from(new Set(restItems.map((m) => m.category)))],
    [restItems]
  );

  const filtered = restItems.filter((m) => {
    if (category !== "All" && m.category !== category) return false;
    if (search.trim() && !m.name.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const openNew = () => {
    setName("");
    setCat("Signature Biryani");
    setPriceRupees("349");
    setDescription("");
    setIsVeg(true);
    setEditing("NEW");
  };

  const openEdit = (item: MenuItem) => {
    setName(item.name);
    setCat(item.category);
    setPriceRupees(String(item.pricePaise / 100));
    setDescription(item.description);
    setIsVeg(item.isVeg);
    setEditing(item);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    saveMenuItem({
      id: editing && editing !== "NEW" ? editing.id : undefined,
      restaurantId: activeRestaurantId,
      name: name.trim(),
      category: cat.trim() || "Specials",
      description: description.trim() || "Freshly prepared dish.",
      pricePaise: Math.max(100, Math.round(Number(priceRupees || 0) * 100)),
      isVeg,
      isAvailable: editing && editing !== "NEW" ? editing.isAvailable : true,
      image: editing && editing !== "NEW" ? editing.image : DEFAULT_FOOD_IMG,
    });
    setEditing(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#231410]">
            Menu Management
          </h1>
          <p className="mt-1 text-sm text-[#6C5249]">
            Toggle item availability instantly or add new seasonal dishes.
          </p>
        </div>
        <Button onClick={openNew}>
          <Plus className="h-4 w-4" /> Add Dish
        </Button>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <SearchInput value={search} onChange={setSearch} placeholder="Search menu items..." className="flex-1 sm:max-w-sm" />
        <div className="flex flex-wrap gap-2">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCategory(c)}
              className={cn(
                "rounded-full border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer",
                category === c
                  ? "border-[#E76814] bg-[#E76814] text-white"
                  : "border-[#E5DEC9] bg-white text-[#714236] hover:border-[#E76814]"
              )}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {isLoadingCatalog ? (
        <MenuGridSkeleton />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {filtered.map((item) => (
          <Card key={item.id} className="p-4 flex gap-4">
            <img
              src={item.image}
              alt={item.name}
              className={cn(
                "h-24 w-24 rounded-xl object-cover shrink-0 bg-[#F3EFE4]",
                !item.isAvailable && "grayscale opacity-60"
              )}
            />
            <div className="min-w-0 flex-1 flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <VegIndicator isVeg={item.isVeg} />
                    <h3 className="font-display text-sm font-bold text-[#231410] truncate">
                      {item.name}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEdit(item)}
                    className="rounded-lg p-1.5 text-[#714236] hover:bg-[#F3EFE4] cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="mt-0.5 text-[11px] text-[#6C5249]">{item.category}</p>
              </div>
              <div className="flex items-center justify-between pt-2">
                <span className="font-display text-sm font-extrabold text-[#231410]">
                  {formatINR(item.pricePaise)}
                </span>
                <button
                  type="button"
                  onClick={() => toggleMenuItemAvailability(item.id)}
                  className="inline-flex items-center gap-2 cursor-pointer"
                >
                  <Badge tone={item.isAvailable ? "success" : "danger"}>
                    {item.isAvailable ? "In Stock" : "Paused"}
                  </Badge>
                </button>
              </div>
            </div>
          </Card>
        ))}
        </div>
      )}

      <Dialog
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing === "NEW" ? "Add New Dish" : "Edit Dish"}
        subtitle="Updates take effect immediately in the customer storefront."
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="text-xs font-bold text-[#714236]">Dish Name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} required className="mt-1" placeholder="e.g., Smoked Malabar Prawns" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-[#714236]">Category</label>
              <Input value={cat} onChange={(e) => setCat(e.target.value)} className="mt-1" />
            </div>
            <div>
              <label className="text-xs font-bold text-[#714236]">Price (₹)</label>
              <Input type="number" min="1" value={priceRupees} onChange={(e) => setPriceRupees(e.target.value)} required className="mt-1" />
            </div>
          </div>
          <div>
            <label className="text-xs font-bold text-[#714236]">Description</label>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} className="mt-1" placeholder="Short appetizing description..." />
          </div>
          <label className="inline-flex items-center gap-2 text-sm font-medium text-[#231410] cursor-pointer">
            <input type="checkbox" checked={isVeg} onChange={(e) => setIsVeg(e.target.checked)} className="accent-emerald-600" />
            Vegetarian dish
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button type="submit">{editing === "NEW" ? "Create Dish" : "Save Changes"}</Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
