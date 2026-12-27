export type UserRole = "CUSTOMER" | "RESTAURANT" | "RIDER" | "ADMIN";

// Strictly mirrors prisma/schema.prisma OrderStatus enum
export type OrderStatus =
  | "PLACED"
  | "CONFIRMED"
  | "PREPARING"
  | "READY_FOR_PICKUP"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED"
  | "REJECTED";

// Strictly mirrors prisma/schema.prisma DeliveryStatus enum
export type DeliveryStatus =
  | "ASSIGNED"
  | "ARRIVED_AT_RESTAURANT"
  | "PICKED_UP"
  | "DELIVERED"
  | "CANCELLED";

// Strictly mirrors prisma/schema.prisma RiderStatus enum
export type RiderStatus = "OFFLINE" | "AVAILABLE" | "ON_DELIVERY";

export type DeliveryOfferStatus =
  | "PENDING"
  | "ACCEPTED"
  | "REJECTED"
  | "EXPIRED"
  | "CANCELLED";

export type DelayReason =
  | "NONE"
  | "RESTAURANT_PREPARATION"
  | "RIDER_ASSIGNMENT"
  | "RIDER_PICKUP"
  | "DELIVERY_TRANSIT"
  | "SYSTEM_DISPATCH"
  | "UNKNOWN";

export type SurgeLevel = "NORMAL" | "ELEVATED" | "HIGH" | "CRITICAL";

export interface LatLng {
  lat: number;
  lng: number;
}

export interface CustomizationOption {
  id: string;
  label: string;
  pricePaise: number;
}

export interface MenuItem {
  id: string;
  restaurantId: string;
  category: string;
  name: string;
  description: string;
  pricePaise: number;
  isVeg: boolean;
  isBestseller?: boolean;
  isAvailable: boolean;
  image: string;
  spiceLevel?: "Mild" | "Medium" | "Fiery";
  customizations?: CustomizationOption[];
}

export interface Restaurant {
  id: string;
  name: string;
  tagline: string;
  cuisines: string[];
  rating: number;
  ratingCount: number;
  deliveryMinutes: number;
  deliveryFeePaise: number;
  costForTwoPaise: number;
  distanceKm: number;
  address: string;
  location: LatLng;
  coverImage: string;
  offerBadge?: string;
  isOpen: boolean;
  isFeatured?: boolean;
  openHours: string;
}

export interface CartItem {
  menuItem: MenuItem;
  restaurantId: string;
  restaurantName: string;
  quantity: number;
  selectedOptions: CustomizationOption[];
}

export interface OrderItemSnapshot {
  menuItemId: string;
  itemName: string;
  quantity: number;
  unitPricePaise: number;
  subtotalPaise: number;
}

export interface OrderTimelineEntry {
  status: OrderStatus;
  timestamp: string;
  note: string;
  actorRole: UserRole | "SYSTEM";
}

export interface Rider {
  id: string;
  name: string;
  phone: string;
  vehicleModel: string;
  vehicleReg: string;
  rating: number;
  status: RiderStatus;
  capacity: number;
  activeOrderIds: string[];
  location: LatLng;
  heading: number;
  todayDeliveries: number;
  todayEarningsPaise: number;
  onlineSince: string;
  avatarInitials: string;
}

export interface DeliveryOffer {
  id: string;
  orderId: string;
  orderCode: string;
  riderId: string;
  restaurantName: string;
  restaurantAddress: string;
  restaurantLocation: LatLng;
  customerAddress: string;
  customerLocation: LatLng;
  distanceKm: number;
  itemCount: number;
  payoutPaise: number;
  status: DeliveryOfferStatus;
  expiresAt: string;
  createdAt: string;
}

export interface Order {
  id: string;
  code: string;
  customerId: string;
  customerName: string;
  restaurantId: string;
  restaurantName: string;
  restaurantLocation: LatLng;
  restaurantAddress: string;
  riderId: string | null;
  deliveryAddress: string;
  deliveryLocation: LatLng;
  items: OrderItemSnapshot[];
  subtotalPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  discountPaise: number;
  totalAmountPaise: number;
  status: OrderStatus;
  deliveryStatus: DeliveryStatus | null;
  paymentStatus: "PENDING" | "SUCCEEDED" | "FAILED";
  paymentMethod: "MOCK_CARD" | "MOCK_UPI";
  etaMinutes: number | null;
  distanceRemainingKm: number | null;
  riderLocation: LatLng | null;
  riderTrail: LatLng[];
  createdAt: string;
  updatedAt: string;
  timeline: OrderTimelineEntry[];
  delayReason?: DelayReason;
  delayMinutes?: number;
  isBatched?: boolean;
  notes?: string;
}

export interface ActivityEvent {
  id: string;
  type: "ORDER" | "DISPATCH" | "PAYMENT" | "DELIVERY" | "ALERT";
  message: string;
  timestamp: string;
  orderCode?: string;
}

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  tone: "success" | "info" | "warning" | "error";
}
