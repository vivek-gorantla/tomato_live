import React, { useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AppProvider, useApp } from "./context/AppContext";
import {
  ADMIN_NAV_ITEMS,
  CustomerLayout,
  DashboardLayout,
  RESTAURANT_NAV_ITEMS,
  RiderLayout,
} from "./components/layout/BrandAndLayouts";
import { ConnectionModal } from "./components/auth/ConnectionModal";
import { TopSyncBar } from "./components/ui/PageSkeletons";
import { ToastViewport } from "./components/ui";

import { HomePage } from "./pages/customer/HomePage";
import { RestaurantsPage } from "./pages/customer/RestaurantsPage";
import { RestaurantDetailPage } from "./pages/customer/RestaurantDetailPage";
import { CheckoutPage } from "./pages/customer/CheckoutPage";
import { TrackingPage } from "./pages/customer/TrackingPage";
import { OrdersHistoryPage } from "./pages/customer/OrdersHistoryPage";

import { RestaurantOverviewPage } from "./pages/restaurant/RestaurantOverviewPage";
import { RestaurantOrdersPage } from "./pages/restaurant/RestaurantOrdersPage";
import { RestaurantMenuPage } from "./pages/restaurant/RestaurantMenuPage";

import { RiderHomePage } from "./pages/rider/RiderHomePage";
import { RiderDeliveryPage } from "./pages/rider/RiderDeliveryPage";
import { RiderHistoryPage } from "./pages/rider/RiderHistoryPage";

import { AdminOverviewPage } from "./pages/admin/AdminOverviewPage";
import { AdminDispatchPage } from "./pages/admin/AdminDispatchPage";
import { AdminAnalyticsPage } from "./pages/admin/AdminAnalyticsPage";

function PageTransition({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  return (
    <div key={location.pathname} className="tl-page-enter">
      {children}
    </div>
  );
}

class PageErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="mx-auto max-w-xl px-4 py-16 text-center space-y-3">
          <h2 className="font-display text-xl font-extrabold text-[#891A10]">
            Something went wrong loading this view
          </h2>
          <p className="text-xs text-[#6C5249] break-words">
            {this.state.error.message}
          </p>
          <button
            type="button"
            onClick={() => {
              this.setState({ error: null });
              window.location.href = "/";
            }}
            className="mt-2 inline-flex items-center rounded-xl bg-[#E76814] px-4 py-2 text-xs font-bold text-white cursor-pointer"
          >
            Reload Home
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [pathname]);
  return null;
}

function AppShell() {
  const {
    orders,
    restaurants,
    activeRestaurantId,
    toasts,
    dismissToast,
    isSyncing,
    isLoadingCatalog,
    isLoadingOrders,
  } = useApp();
  const activeRestaurantName =
    restaurants.find((r) => r.id === activeRestaurantId)?.name ?? "Tomato Live Kitchen";

  const restPendingCount = orders.filter(
    (o) =>
      o.restaurantId === activeRestaurantId &&
      (o.status === "PLACED" || o.status === "CONFIRMED" || o.status === "PREPARING")
  ).length;
  const unassignedCount = orders.filter(
    (o) => o.status === "READY_FOR_PICKUP" && !o.riderId
  ).length;

  return (
    <>
      <ScrollToTop />
      <TopSyncBar active={isSyncing || isLoadingCatalog || isLoadingOrders} />
      <PageErrorBoundary>
        <Routes>
          {/* Customer Storefront & Live Tracking */}
          <Route path="/" element={<CustomerLayout><PageTransition><HomePage /></PageTransition></CustomerLayout>} />
          <Route path="/restaurants" element={<CustomerLayout><PageTransition><RestaurantsPage /></PageTransition></CustomerLayout>} />
          <Route path="/restaurants/:id" element={<CustomerLayout><PageTransition><RestaurantDetailPage /></PageTransition></CustomerLayout>} />
          <Route path="/checkout" element={<CustomerLayout><PageTransition><CheckoutPage /></PageTransition></CustomerLayout>} />
          <Route path="/orders" element={<CustomerLayout><PageTransition><OrdersHistoryPage /></PageTransition></CustomerLayout>} />
          <Route path="/track/:orderId" element={<CustomerLayout><PageTransition><TrackingPage /></PageTransition></CustomerLayout>} />

          {/* Restaurant / Merchant Dashboard */}
          <Route
            path="/restaurant"
            element={
              <DashboardLayout roleTitle="Kitchen Partner" roleSubtitle={activeRestaurantName} navItems={RESTAURANT_NAV_ITEMS(restPendingCount)}>
                <PageTransition><RestaurantOverviewPage /></PageTransition>
              </DashboardLayout>
            }
          />
          <Route
            path="/restaurant/orders"
            element={
              <DashboardLayout roleTitle="Kitchen Partner" roleSubtitle={activeRestaurantName} navItems={RESTAURANT_NAV_ITEMS(restPendingCount)}>
                <PageTransition><RestaurantOrdersPage /></PageTransition>
              </DashboardLayout>
            }
          />
          <Route
            path="/restaurant/menu"
            element={
              <DashboardLayout roleTitle="Kitchen Partner" roleSubtitle={activeRestaurantName} navItems={RESTAURANT_NAV_ITEMS(restPendingCount)}>
                <PageTransition><RestaurantMenuPage /></PageTransition>
              </DashboardLayout>
            }
          />

          {/* Delivery Rider App (Mobile-First) */}
          <Route path="/rider" element={<RiderLayout><PageTransition><RiderHomePage /></PageTransition></RiderLayout>} />
          <Route path="/rider/delivery" element={<RiderLayout><PageTransition><RiderDeliveryPage /></PageTransition></RiderLayout>} />
          <Route path="/rider/history" element={<RiderLayout><PageTransition><RiderHistoryPage /></PageTransition></RiderLayout>} />

          {/* Admin / Operations Control Tower */}
          <Route
            path="/admin"
            element={
              <DashboardLayout roleTitle="Ops Control Tower" roleSubtitle="Bengaluru Metro Fleet" navItems={ADMIN_NAV_ITEMS(unassignedCount)}>
                <PageTransition><AdminOverviewPage /></PageTransition>
              </DashboardLayout>
            }
          />
          <Route
            path="/admin/dispatch"
            element={
              <DashboardLayout roleTitle="Ops Control Tower" roleSubtitle="Bengaluru Metro Fleet" navItems={ADMIN_NAV_ITEMS(unassignedCount)}>
                <PageTransition><AdminDispatchPage /></PageTransition>
              </DashboardLayout>
            }
          />
          <Route
            path="/admin/analytics"
            element={
              <DashboardLayout roleTitle="Ops Control Tower" roleSubtitle="Bengaluru Metro Fleet" navItems={ADMIN_NAV_ITEMS(unassignedCount)}>
                <PageTransition><AdminAnalyticsPage /></PageTransition>
              </DashboardLayout>
            }
          />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </PageErrorBoundary>

      <ConnectionModal />
      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}

export default function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}
