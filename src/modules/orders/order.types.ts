import type { OrderStatus } from "../../generated/prisma/enums.js";

export interface OrderItemInput {
    menuItemId: string;
    quantity: number;
}

export interface CreateOrderInput {
    restaurantId: string;
    items: OrderItemInput[];
    deliveryAddress: string;
    deliveryLatitude?: number | null;
    deliveryLongitude?: number | null;
    notes?: string | null;
}

export interface OrderItemSnapshot {
    id: string;
    menuItemId: string;
    itemName: string;
    quantity: number;
    unitPricePaise: number;
    subtotalPaise: number;
}

export interface OrderStatusHistoryEntry {
    id: string;
    previousStatus: OrderStatus | null;
    newStatus: OrderStatus;
    changedBy: string;
    note: string | null;
    createdAt: Date;
}

export interface OrderDetail {
    id: string;
    customerId: string;
    restaurantId: string;
    riderId: string | null;
    totalAmountPaise: number;
    status: OrderStatus;
    deliveryAddress: string;
    deliveryLatitude: number | null;
    deliveryLongitude: number | null;
    notes: string | null;
    rejectionReason: string | null;
    cancellationReason: string | null;
    createdAt: Date;
    updatedAt: Date;
    items: OrderItemSnapshot[];
    statusHistory: OrderStatusHistoryEntry[];
}

export interface CreateOrderResponseBody {
    success: true;
    data: {
        order: OrderDetail;
    };
}

export interface CreateOrderResult {
    statusCode: number;
    body: CreateOrderResponseBody;
    replayed: boolean;
}

export interface AcceptOrderInput {
    note?: string | null;
}

export interface ReasonActionInput {
    reason?: string | null;
}

export interface UpdateOrderStatusInput {
    status: OrderStatus;
    note?: string | null;
}

export interface AssignRiderInput {
    riderId: string;
}

export interface ListOrdersQuery {
    page: number;
    limit: number;
    status?: OrderStatus;
    restaurantId?: string;
}

export interface OrderSummary {
    id: string;
    customerId: string;
    restaurantId: string;
    riderId: string | null;
    totalAmountPaise: number;
    status: OrderStatus;
    deliveryAddress: string;
    createdAt: Date;
    updatedAt: Date;
    restaurant: {
        id: string;
        name: string;
    };
    itemCount: number;
}

export interface PaginatedOrders {
    items: OrderSummary[];
    pagination: {
        page: number;
        limit: number;
        total: number;
        totalPages: number;
    };
}
