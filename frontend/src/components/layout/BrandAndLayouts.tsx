import React, { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  Activity,
  BarChart3,
  Bike,
  ChevronDown,
  ClipboardList,
  Compass,
  History,
  Home,
  LayoutDashboard,
  MapPin,
  Menu,
  Radio,
  ShieldCheck,
  ShoppingBag,
  Store,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { SAVED_ADDRESSES } from "../../data/mockData";
import { cn } from "../../lib/utils";
import type { UserRole } from "../../types";
import { ConnectionStatusButton } from "../auth/ConnectionModal";
import { CartDrawer } from "../food/FoodComponents";
import { Button } from "../ui";

export function AppLogo({ compact = false }: { compact?: boolean }) {
  return (
    <Link to="/" className="inline-flex items-center gap-2.5 shrink-0">
      <span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-[#E76814] text-white shadow-sm shadow-[#E76814]/30">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
          <circle cx="12" cy="13.5" r="7" fill="currentColor" opacity="0.95" />
          <path
            d="M12 6.5C12 4.5 13.5 3.5 14.5 3M12 6.5C10.2 5.2 8.7 5.5 8 6.8M12 6.5C13.8 5.2 15.3 5.5 16 6.8"
            stroke="#FBF8F3"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <ellipse cx="9.6" cy="11.4" rx="1.6" ry="0.9" fill="#FFFFFF" opacity="0.45" transform="rotate(-25 9.6 11.4)" />
        </svg>
        <span className="absolute -right-0.5 -top-0.5 flex h-2.5 w-2.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#891A10] opacity-75" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#891A10] ring-2 ring-white" />
        </span>
      </span>
      {!compact && (
        <span className="flex flex-col leading-none">
          <span className="font-display text-lg font-extrabold tracking-tight text-[#231410]">
            Tomato<span className="text-[#E76814]">Live</span>
          </span>
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#714236]">
            Delivered Live
          </span>
        </span>
      )}
    </Link>
  );
}

const ROLE_META: Array<{ role: UserRole; label: string; to: string; icon: React.ReactNode }> = [
  { role: "CUSTOMER", label: "Customer", to: "/", icon: <Home className="h-3.5 w-3.5" /> },
  { role: "RESTAURANT", label: "Kitchen", to: "/restaurant", icon: <Store className="h-3.5 w-3.5" /> },
  { role: "RIDER", label: "Rider", to: "/rider", icon: <Bike className="h-3.5 w-3.5" /> },
  { role: "ADMIN", label: "Ops Admin", to: "/admin", icon: <ShieldCheck className="h-3.5 w-3.5" /> },
];

export function RoleSwitcher({ className }: { className?: string }) {
  const { setActiveRole } = useApp();
  const location = useLocation();
  const navigate = useNavigate();

  const currentRole: UserRole = location.pathname.startsWith("/restaurant")
    ? "RESTAURANT"
    : location.pathname.startsWith("/rider")
      ? "RIDER"
      : location.pathname.startsWith("/admin")
        ? "ADMIN"
        : "CUSTOMER";

  return (
    <div
      className={cn(
        "inline-flex items-center rounded-full border border-[#E5DEC9] bg-[#F3EFE4] p-1",
        className
      )}
    >
      {ROLE_META.map((item) => {
        const active = item.role === currentRole;
        return (
          <button
            key={item.role}
            type="button"
            onClick={() => {
              setActiveRole(item.role);
              navigate(item.to);
            }}
            className={cn(
              "relative inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap",
              active ? "text-white" : "text-[#714236] hover:text-[#231410]"
            )}
          >
            {active && (
              <motion.span
                layoutId="role-pill-bg"
                transition={{ type: "spring", stiffness: 420, damping: 32 }}
                className="absolute inset-0 rounded-full bg-[#E76814] shadow-sm"
              />
            )}
            <span className="relative z-10 flex items-center gap-1.5">
              {item.icon}
              <span className="hidden sm:inline">{item.label}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function CustomerLayout({ children }: { children: React.ReactNode }) {
  const { selectedAddressId, setSelectedAddressId, cartCount, orders } = useApp();
  const [cartOpen, setCartOpen] = useState(false);
  const [addrOpen, setAddrOpen] = useState(false);
  const location = useLocation();
  const activeOrder = orders.find(
    (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED" && o.status !== "REJECTED"
  );
  const currentAddress =
    SAVED_ADDRESSES.find((a) => a.id === selectedAddressId) ?? SAVED_ADDRESSES[0];

  const navLinks = [
    { label: "Home", to: "/" },
    { label: "Discover", to: "/restaurants" },
    { label: "Orders", to: "/orders" },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#FBF8F3]">
      <header className="sticky top-0 z-30 border-b border-[#E5DEC9]/90 bg-[#FBF8F3]/92 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-4">
            <AppLogo />
            <div className="relative hidden lg:block">
              <button
                type="button"
                onClick={() => setAddrOpen((o) => !o)}
                className="flex items-center gap-1.5 rounded-xl border border-[#E5DEC9] bg-white px-3 py-1.5 text-left text-xs transition hover:border-[#E76814] cursor-pointer"
              >
                <MapPin className="h-3.5 w-3.5 text-[#E76814]" />
                <span className="max-w-[160px] truncate font-semibold text-[#231410]">
                  {currentAddress.label}
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-[#714236]" />
              </button>
              {addrOpen && (
                <div className="absolute left-0 top-11 z-40 w-72 rounded-2xl border border-[#E5DEC9] bg-white p-2 shadow-[var(--shadow-floating)]">
                  {SAVED_ADDRESSES.map((addr) => (
                    <button
                      key={addr.id}
                      type="button"
                      onClick={() => {
                        setSelectedAddressId(addr.id);
                        setAddrOpen(false);
                      }}
                      className={cn(
                        "flex w-full flex-col rounded-xl px-3 py-2 text-left transition cursor-pointer",
                        addr.id === selectedAddressId
                          ? "bg-[#E76814]/10 text-[#231410]"
                          : "hover:bg-[#F3EFE4]"
                      )}
                    >
                      <span className="text-xs font-bold">{addr.label}</span>
                      <span className="text-[11px] text-[#6C5249] line-clamp-1">
                        {addr.address}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <nav className="hidden md:flex items-center gap-1 shrink-0">
            {navLinks.map((link) => {
              const active =
                link.to === "/"
                  ? location.pathname === "/"
                  : location.pathname.startsWith(link.to);
              return (
                <Link
                  key={link.to}
                  to={link.to}
                  className={cn(
                    "whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold transition-colors",
                    active
                      ? "bg-[#E76814]/10 text-[#E76814]"
                      : "text-[#714236] hover:bg-[#F3EFE4] hover:text-[#231410]"
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
            {activeOrder && (
              <Link
                to={`/track/${activeOrder.id}`}
                title={`Track ${activeOrder.code} live`}
                className="ml-1 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#891A10]/10 px-3 py-1.5 text-xs font-bold text-[#891A10] hover:bg-[#891A10]/15"
              >
                <span className="relative flex h-2 w-2 shrink-0">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#B8210F] opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-[#B8210F]" />
                </span>
                <span>Live</span>
                <span className="hidden 2xl:inline">{activeOrder.code}</span>
              </Link>
            )}
          </nav>

          <div className="flex items-center gap-2">
            <div className="hidden xl:block">
              <RoleSwitcher />
            </div>
            <ConnectionStatusButton />
            <Button
              variant="primary"
              size="md"
              onClick={() => setCartOpen(true)}
              className="relative"
            >
              <ShoppingBag className="h-4 w-4" />
              <span className="hidden sm:inline">Cart</span>
              {cartCount > 0 && (
                <motion.span
                  key={cartCount}
                  initial={{ scale: 0.6 }}
                  animate={{ scale: 1 }}
                  className="ml-0.5 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-white px-1.5 text-[11px] font-extrabold text-[#E76814]"
                >
                  {cartCount}
                </motion.span>
              )}
            </Button>
          </div>
        </div>

        {/* Compact role switcher on tablet/mobile */}
        <div className="flex xl:hidden justify-center border-t border-[#E5DEC9]/60 bg-[#FBF8F3] px-3 py-1.5">
          <RoleSwitcher />
        </div>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="mt-16 border-t border-[#E5DEC9] bg-[#F3EFE4]/70">
        <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
          <div className="grid grid-cols-1 gap-8 md:grid-cols-4">
            <div>
              <AppLogo />
              <p className="mt-3 text-xs leading-relaxed text-[#6C5249]">
                Good food. Great moments. Delivered live. Powered by real-time geo-dispatch,
                sub-second SSE tracking, and verified kitchen workflows.
              </p>
            </div>
            <div>
              <h4 className="font-display text-xs font-bold uppercase tracking-wider text-[#231410]">
                Order
              </h4>
              <ul className="mt-3 space-y-2 text-xs text-[#6C5249]">
                <li><Link to="/restaurants" className="hover:text-[#E76814]">Browse Restaurants</Link></li>
                <li><Link to="/orders" className="hover:text-[#E76814]">Order History</Link></li>
                <li><Link to="/checkout" className="hover:text-[#E76814]">Cart & Checkout</Link></li>
              </ul>
            </div>
            <div>
              <h4 className="font-display text-xs font-bold uppercase tracking-wider text-[#231410]">
                Workspaces
              </h4>
              <ul className="mt-3 space-y-2 text-xs text-[#6C5249]">
                <li><Link to="/restaurant" className="hover:text-[#E76814]">Restaurant Dashboard</Link></li>
                <li><Link to="/rider" className="hover:text-[#E76814]">Delivery Rider App</Link></li>
                <li><Link to="/admin" className="hover:text-[#E76814]">Admin Operations</Link></li>
              </ul>
            </div>
            <div>
              <h4 className="font-display text-xs font-bold uppercase tracking-wider text-[#231410]">
                Live Platform
              </h4>
              <p className="mt-3 text-xs text-[#6C5249]">
                Connected to Tomato Live on Railway with real-time geo-dispatch, SSE tracking,
                and grounded Azure OpenAI support.
              </p>
            </div>
          </div>
          <div className="mt-8 border-t border-[#D8D4BC]/70 pt-5 text-xs text-[#714236] flex flex-wrap justify-between gap-2">
            <span>© {new Date().getFullYear()} Tomato Live. Crafted for speed & clarity.</span>
            <span>Bengaluru · Indiranagar · MG Road · Koramangala</span>
          </div>
        </div>
      </footer>

      {/* Mobile bottom nav */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 flex md:hidden items-center justify-around border-t border-[#E5DEC9] bg-white/95 backdrop-blur-md py-2">
        <Link to="/" className={cn("flex flex-col items-center text-[10px] font-semibold", location.pathname === "/" ? "text-[#E76814]" : "text-[#714236]")}>
          <Home className="h-5 w-5" /> Home
        </Link>
        <Link to="/restaurants" className={cn("flex flex-col items-center text-[10px] font-semibold", location.pathname.startsWith("/restaurants") ? "text-[#E76814]" : "text-[#714236]")}>
          <Compass className="h-5 w-5" /> Discover
        </Link>
        {activeOrder && (
          <Link to={`/track/${activeOrder.id}`} className="flex flex-col items-center text-[10px] font-bold text-[#891A10]">
            <Radio className="h-5 w-5" /> Track
          </Link>
        )}
        <Link to="/orders" className={cn("flex flex-col items-center text-[10px] font-semibold", location.pathname === "/orders" ? "text-[#E76814]" : "text-[#714236]")}>
          <History className="h-5 w-5" /> Orders
        </Link>
      </nav>

      <CartDrawer open={cartOpen} onClose={() => setCartOpen(false)} />
    </div>
  );
}

export function DashboardLayout({
  roleTitle,
  roleSubtitle,
  navItems,
  children,
}: {
  roleTitle: string;
  roleSubtitle: string;
  navItems: Array<{ label: string; to: string; icon: React.ReactNode; badge?: number }>;
  children: React.ReactNode;
}) {
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <div className="min-h-screen flex bg-[#FBF8F3]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-[#E5DEC9] bg-white">
        <div className="flex h-16 items-center px-5 border-b border-[#E5DEC9]">
          <AppLogo />
        </div>
        <div className="px-5 py-4 border-b border-[#E5DEC9]/60 bg-[#FBF8F3]">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#E76814]">
            {roleTitle}
          </p>
          <p className="mt-0.5 text-xs text-[#6C5249] truncate">{roleSubtitle}</p>
        </div>
        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const active =
              item.to === navItems[0].to
                ? location.pathname === item.to
                : location.pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={cn(
                  "flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-all",
                  active
                    ? "bg-[#E76814] text-white shadow-sm shadow-[#E76814]/25"
                    : "text-[#714236] hover:bg-[#F3EFE4] hover:text-[#231410]"
                )}
              >
                <span className="flex items-center gap-2.5">
                  {item.icon}
                  {item.label}
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px] font-bold",
                      active ? "bg-white/25 text-white" : "bg-[#891A10] text-white"
                    )}
                  >
                    {item.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
        <div className="border-t border-[#E5DEC9] p-4 text-[11px] text-[#6C5249]">
          <p className="font-semibold text-[#231410]">Sample Operations Mode</p>
          <p className="mt-0.5">Live mock adapter · backend untouched.</p>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-[#231410]/45" onClick={() => setSidebarOpen(false)} />
          <div className="relative z-10 w-64 bg-white flex flex-col h-full shadow-2xl">
            <div className="flex h-16 items-center justify-between px-4 border-b border-[#E5DEC9]">
              <AppLogo />
              <button onClick={() => setSidebarOpen(false)} className="p-1.5 text-[#714236]">
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="p-3 space-y-1">
              {navItems.map((item) => {
                const active =
                  item.to === navItems[0].to
                    ? location.pathname === item.to
                    : location.pathname.startsWith(item.to);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setSidebarOpen(false)}
                    className={cn(
                      "flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-semibold",
                      active ? "bg-[#E76814] text-white" : "text-[#714236] hover:bg-[#F3EFE4]"
                    )}
                  >
                    <span className="flex items-center gap-2.5">
                      {item.icon}
                      {item.label}
                    </span>
                  </Link>
                );
              })}
            </nav>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-[#E5DEC9] bg-white/90 px-4 sm:px-6 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg p-2 text-[#714236] hover:bg-[#F3EFE4] lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="lg:hidden">
              <AppLogo compact />
            </div>
            <div className="hidden sm:block">
              <p className="font-display text-sm font-bold text-[#231410]">{roleTitle}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <ConnectionStatusButton />
            <RoleSwitcher />
          </div>
        </header>
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}

export function RiderLayout({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const tabs = [
    { label: "Home", to: "/rider", icon: <Bike className="h-5 w-5" /> },
    { label: "Delivery", to: "/rider/delivery", icon: <Radio className="h-5 w-5" /> },
    { label: "History", to: "/rider/history", icon: <History className="h-5 w-5" /> },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#FBF8F3]">
      <header className="sticky top-0 z-30 border-b border-[#E5DEC9] bg-white/92 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between gap-2 px-4">
          <AppLogo />
          <div className="flex items-center gap-2">
            <ConnectionStatusButton />
            <RoleSwitcher />
          </div>
        </div>
      </header>
      <main className="flex-1 mx-auto w-full max-w-4xl px-4 py-5 pb-24">
        {children}
      </main>
      <nav className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#E5DEC9] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-md items-center justify-around py-2">
          {tabs.map((tab) => {
            const active =
              tab.to === "/rider"
                ? location.pathname === "/rider"
                : location.pathname.startsWith(tab.to);
            return (
              <Link
                key={tab.to}
                to={tab.to}
                className={cn(
                  "flex flex-col items-center gap-0.5 rounded-xl px-5 py-1 text-[11px] font-bold transition",
                  active ? "text-[#E76814]" : "text-[#714236]"
                )}
              >
                {tab.icon}
                {tab.label}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

export const RESTAURANT_NAV_ITEMS = (pendingCount: number) => [
  { label: "Overview", to: "/restaurant", icon: <LayoutDashboard className="h-4 w-4" /> },
  { label: "Orders", to: "/restaurant/orders", icon: <ClipboardList className="h-4 w-4" />, badge: pendingCount },
  { label: "Menu", to: "/restaurant/menu", icon: <UtensilsCrossed className="h-4 w-4" /> },
];

export const ADMIN_NAV_ITEMS = (unassignedCount: number) => [
  { label: "Live Ops", to: "/admin", icon: <Activity className="h-4 w-4" /> },
  { label: "Dispatch", to: "/admin/dispatch", icon: <Radio className="h-4 w-4" />, badge: unassignedCount },
  { label: "Analytics", to: "/admin/analytics", icon: <BarChart3 className="h-4 w-4" /> },
];
