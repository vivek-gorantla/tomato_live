import { Prisma } from "../../generated/prisma/client.js";
import {
    DeliveryOfferStatus,
    DeliveryStatus,
    IdempotencyStatus,
    OrderStatus,
    OutboxStatus,
    PaymentStatus,
    Role,
    UserStatus
} from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { logger } from "../../config/logger.js";
import { AppError } from "../../shared/errors/app-error.js";
import { invalidateRestaurantMenuCache } from "../restaurants/restaurant.service.js";
import { DISPATCH_EVENTS } from "../dispatch/dispatch.constants.js";
import {
    ensureDeliveryAssignedInTx,
    publishDeliveryLifecycleUpdateSafely,
    syncDeliveryOnOrderStatusInTx
} from "../tracking/delivery.service.js";
import {
    IDEMPOTENCY_TTL_MS,
    MAX_ORDER_AMOUNT_PAISE,
    ORDER_DETAIL_SELECT,
    ORDER_ERROR_CODES,
    ORDER_SUMMARY_SELECT
} from "./order.constants.js";
import {
    computeOrderRequestHash,
    findAndResolveIdempotencyRecord,
    mergeAndSortOrderItems
} from "./idempotency.service.js";
import {
    assertOrderTransitionAllowed,
    getTransitionRule,
    RESTOCKING_TARGET_STATUSES,
    TERMINAL_ORDER_STATUSES,
    type OrderActor
} from "./order.state-machine.js";
import type {
    CreateOrderInput,
    CreateOrderResponseBody,
    CreateOrderResult,
    ListOrdersQuery,
    OrderDetail,
    PaginatedOrders
} from "./order.types.js";

interface DecrementedMenuItemRow {
    id: string;
    name: string;
    pricePaise: number;
    stockQuantity: number | null;
}

function isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function createOrder(
    customerId: string,
    idempotencyKey: string,
    input: CreateOrderInput
): Promise<CreateOrderResult> {
    const normalizedNotes = input.notes ?? null;
    const sortedItems = mergeAndSortOrderItems(input.items);
    const hasDeliveryCoords =
        input.deliveryLatitude !== undefined &&
        input.deliveryLatitude !== null &&
        input.deliveryLongitude !== undefined &&
        input.deliveryLongitude !== null;
    const requestHash = computeOrderRequestHash({
        restaurantId: input.restaurantId,
        deliveryAddress: input.deliveryAddress,
        ...(hasDeliveryCoords
            ? {
                  deliveryLatitude: input.deliveryLatitude,
                  deliveryLongitude: input.deliveryLongitude
              }
            : {}),
        notes: normalizedNotes,
        items: sortedItems
    });

    // Fast path for sequential retries before opening a write transaction.
    const existingResult = await findAndResolveIdempotencyRecord(
        customerId,
        idempotencyKey,
        requestHash
    );
    if (existingResult) {
        logger.info({ customerId, idempotencyKey }, "Replayed idempotent order creation");
        return existingResult;
    }

    let decrementedFiniteStock = false;

    try {
        const result = await prisma.$transaction(async (tx) => {
            // 1. Claim the idempotency key inside the same transaction as order creation.
            //    Concurrent duplicates block on PostgreSQL's unique index until this tx finishes.
            const idempotencyRecord = await tx.idempotencyRecord.create({
                data: {
                    customerId,
                    idempotencyKey,
                    requestHash,
                    status: IdempotencyStatus.PROCESSING,
                    expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS)
                },
                select: { id: true }
            });

            // 2. Verify the target restaurant exists and is active.
            const restaurant = await tx.restaurant.findUnique({
                where: { id: input.restaurantId },
                select: { id: true, isActive: true }
            });

            if (!restaurant) {
                throw new AppError(
                    404,
                    "Restaurant not found",
                    ORDER_ERROR_CODES.RESTAURANT_NOT_FOUND
                );
            }

            if (!restaurant.isActive) {
                throw new AppError(
                    409,
                    "Restaurant is currently not accepting orders",
                    ORDER_ERROR_CODES.RESTAURANT_INACTIVE
                );
            }

            // 3. Fetch requested items strictly from PostgreSQL (never trust client prices).
            const requestedIds = sortedItems.map((item) => item.menuItemId);
            const dbItems = await tx.menuItem.findMany({
                where: {
                    id: { in: requestedIds },
                    category: {
                        restaurantId: input.restaurantId,
                        isActive: true
                    }
                },
                select: {
                    id: true,
                    name: true,
                    isAvailable: true,
                    stockQuantity: true
                }
            });

            const dbItemMap = new Map(dbItems.map((item) => [item.id, item]));
            const missingIds = requestedIds.filter((id) => !dbItemMap.has(id));
            if (missingIds.length > 0) {
                throw new AppError(
                    404,
                    "One or more menu items were not found for this restaurant",
                    ORDER_ERROR_CODES.MENU_ITEM_NOT_FOUND,
                    { missingMenuItemIds: missingIds }
                );
            }

            // 4. Atomically validate availability & decrement finite stock in sorted UUID order
            //    to prevent both overselling and deadlocks under concurrent orders.
            const orderItemSnapshots: Array<{
                menuItemId: string;
                itemName: string;
                quantity: number;
                unitPricePaise: number;
                subtotalPaise: number;
            }> = [];

            let totalAmountPaise = 0;

            for (const item of sortedItems) {
                const meta = dbItemMap.get(item.menuItemId)!;

                if (!meta.isAvailable) {
                    throw new AppError(
                        409,
                        `Menu item "${meta.name}" is currently unavailable`,
                        ORDER_ERROR_CODES.MENU_ITEM_UNAVAILABLE,
                        { menuItemId: meta.id }
                    );
                }

                const updatedRows = await tx.$queryRaw<DecrementedMenuItemRow[]>`
                    UPDATE "menu_items"
                    SET "stockQuantity" = CASE
                        WHEN "stockQuantity" IS NULL THEN NULL
                        ELSE "stockQuantity" - ${item.quantity}::integer
                    END,
                    "updatedAt" = NOW()
                    WHERE "id" = ${item.menuItemId}::uuid
                      AND "isAvailable" = true
                      AND ("stockQuantity" IS NULL OR "stockQuantity" >= ${item.quantity}::integer)
                    RETURNING "id", "name", "pricePaise", "stockQuantity"
                `;

                if (updatedRows.length !== 1) {
                    const current = await tx.menuItem.findUnique({
                        where: { id: item.menuItemId },
                        select: { isAvailable: true, name: true, stockQuantity: true }
                    });

                    if (!current || !current.isAvailable) {
                        throw new AppError(
                            409,
                            `Menu item "${current?.name ?? meta.name}" is currently unavailable`,
                            ORDER_ERROR_CODES.MENU_ITEM_UNAVAILABLE,
                            { menuItemId: item.menuItemId }
                        );
                    }

                    throw new AppError(
                        409,
                        `Insufficient stock for "${current.name}"`,
                        ORDER_ERROR_CODES.INSUFFICIENT_STOCK,
                        {
                            menuItemId: item.menuItemId,
                            requested: item.quantity,
                            available: current.stockQuantity
                        }
                    );
                }

                const lockedItem = updatedRows[0];
                if (lockedItem.stockQuantity !== null) {
                    decrementedFiniteStock = true;
                }

                const unitPricePaise = lockedItem.pricePaise;
                const subtotalPaise = unitPricePaise * item.quantity;
                totalAmountPaise += subtotalPaise;

                if (
                    !Number.isSafeInteger(subtotalPaise) ||
                    subtotalPaise > MAX_ORDER_AMOUNT_PAISE ||
                    !Number.isSafeInteger(totalAmountPaise) ||
                    totalAmountPaise > MAX_ORDER_AMOUNT_PAISE
                ) {
                    throw new AppError(
                        400,
                        "Order amount exceeds maximum supported limit",
                        ORDER_ERROR_CODES.ORDER_AMOUNT_LIMIT_EXCEEDED
                    );
                }

                orderItemSnapshots.push({
                    menuItemId: lockedItem.id,
                    itemName: lockedItem.name,
                    quantity: item.quantity,
                    unitPricePaise,
                    subtotalPaise
                });
            }

            // 5. Create Order, OrderItem snapshots, and initial OrderStatusHistory atomically.
            const order = await tx.order.create({
                data: {
                    customerId,
                    restaurantId: input.restaurantId,
                    totalAmountPaise,
                    status: OrderStatus.PLACED,
                    deliveryAddress: input.deliveryAddress,
                    deliveryLatitude: input.deliveryLatitude ?? null,
                    deliveryLongitude: input.deliveryLongitude ?? null,
                    notes: normalizedNotes,
                    items: {
                        create: orderItemSnapshots
                    },
                    statusHistory: {
                        create: {
                            previousStatus: null,
                            newStatus: OrderStatus.PLACED,
                            changedBy: customerId,
                            note: "Order placed"
                        }
                    }
                },
                select: ORDER_DETAIL_SELECT
            });

            const responseBody: CreateOrderResponseBody = {
                success: true,
                data: { order }
            };

            const serializedBody = JSON.parse(
                JSON.stringify(responseBody)
            ) as Prisma.InputJsonValue;

            // 6. Mark idempotency record COMPLETED with the exact serialized HTTP response.
            await tx.idempotencyRecord.update({
                where: { id: idempotencyRecord.id },
                data: {
                    status: IdempotencyStatus.COMPLETED,
                    orderId: order.id,
                    statusCode: 201,
                    responseBody: serializedBody
                }
            });

            return {
                statusCode: 201,
                body: serializedBody as unknown as CreateOrderResponseBody,
                replayed: false
            };
        });

        // Best-effort cache invalidation so menu views reflect decremented stock quantities.
        if (decrementedFiniteStock) {
            await invalidateRestaurantMenuCache(input.restaurantId);
        }

        logger.info(
            {
                orderId: result.body.data.order.id,
                customerId,
                restaurantId: input.restaurantId,
                totalAmountPaise: result.body.data.order.totalAmountPaise
            },
            "Order created"
        );

        return result;
    } catch (error) {
        if (isUniqueConstraintError(error)) {
            const resolved = await findAndResolveIdempotencyRecord(
                customerId,
                idempotencyKey,
                requestHash
            );
            if (resolved) {
                logger.info(
                    { customerId, idempotencyKey },
                    "Replayed concurrent idempotent order creation"
                );
                return resolved;
            }
        }
        throw error;
    }
}

export async function transitionOrderStatus(params: {
    orderId: string;
    targetStatus: OrderStatus;
    actor: OrderActor;
    note?: string | null;
    reason?: string | null;
    requirePaymentForConfirm?: boolean;
}): Promise<OrderDetail> {
    const {
        orderId,
        targetStatus,
        actor,
        note = null,
        reason = null,
        requirePaymentForConfirm = false
    } = params;

    let restockedRestaurantId: string | null = null;
    const { updatedOrder, deliverySyncOutcome } = await prisma.$transaction(async (tx) => {
        const currentOrder = await tx.order.findUnique({
            where: { id: orderId },
            select: {
                id: true,
                status: true,
                customerId: true,
                restaurantId: true,
                riderId: true,
                restaurant: {
                    select: {
                        ownerId: true
                    }
                },
                items: {
                    orderBy: { menuItemId: "asc" },
                    select: {
                        menuItemId: true,
                        quantity: true
                    }
                }
            }
        });

        if (!currentOrder) {
            throw new AppError(404, "Order not found", ORDER_ERROR_CODES.ORDER_NOT_FOUND);
        }

        assertOrderTransitionAllowed(
            {
                id: currentOrder.id,
                status: currentOrder.status,
                customerId: currentOrder.customerId,
                restaurantOwnerId: currentOrder.restaurant.ownerId,
                riderId: currentOrder.riderId
            },
            targetStatus,
            actor
        );

        // M6 safeguard: never accept/confirm an unpaid order when enforced.
        if (
            requirePaymentForConfirm &&
            currentOrder.status === OrderStatus.PLACED &&
            targetStatus === OrderStatus.CONFIRMED
        ) {
            const succeededPayment = await tx.payment.findFirst({
                where: {
                    orderId,
                    status: PaymentStatus.SUCCEEDED
                },
                select: { id: true }
            });
            if (!succeededPayment) {
                throw new AppError(
                    402,
                    "Payment must succeed before an order can be accepted",
                    ORDER_ERROR_CODES.PAYMENT_REQUIRED
                );
            }
        }

        // Optimistic compare-and-swap ensures concurrent transitions cannot double-apply or double-restock.
        const updated = await tx.order.updateMany({
            where: {
                id: orderId,
                status: currentOrder.status
            },
            data: {
                status: targetStatus,
                ...(targetStatus === OrderStatus.REJECTED && reason !== null
                    ? { rejectionReason: reason }
                    : {}),
                ...(targetStatus === OrderStatus.CANCELLED && reason !== null
                    ? { cancellationReason: reason }
                    : {})
            }
        });

        if (updated.count !== 1) {
            throw new AppError(
                409,
                "Order status was modified concurrently. Please refresh and retry.",
                ORDER_ERROR_CODES.ORDER_STATUS_CONFLICT
            );
        }

        const historyNote =
            note ?? reason ?? `Status changed from ${currentOrder.status} to ${targetStatus}`;

        await tx.orderStatusHistory.create({
            data: {
                orderId,
                previousStatus: currentOrder.status,
                newStatus: targetStatus,
                changedBy: actor.id,
                note: historyNote
            }
        });

        // Emit ORDER_READY_FOR_PICKUP atomically so the outbox worker dispatches reliably.
        if (targetStatus === OrderStatus.READY_FOR_PICKUP) {
            await tx.outboxEvent.create({
                data: {
                    eventType: DISPATCH_EVENTS.ORDER_READY_FOR_PICKUP,
                    aggregateId: orderId,
                    payload: { orderId },
                    status: OutboxStatus.PENDING
                }
            });
        }

        // Cancel any lingering PENDING delivery offers when an order is cancelled or rejected.
        if (
            targetStatus === OrderStatus.CANCELLED ||
            targetStatus === OrderStatus.REJECTED
        ) {
            await tx.deliveryOffer.updateMany({
                where: {
                    orderId,
                    status: DeliveryOfferStatus.PENDING
                },
                data: {
                    status: DeliveryOfferStatus.CANCELLED
                }
            });
        }

        // Lock rider profile before delivery sync when a rider is assigned (lock order: orders -> rider_profiles -> deliveries).
        if (currentOrder.riderId) {
            await tx.$queryRaw<Array<{ id: string }>>`
                SELECT id FROM rider_profiles WHERE "userId" = ${currentOrder.riderId}::uuid FOR UPDATE
            `;
        }

        const synced = await syncDeliveryOnOrderStatusInTx(tx, {
            orderId,
            riderUserId: currentOrder.riderId,
            newOrderStatus: targetStatus
        });
        const syncOutcome: {
            deliveryStatus: DeliveryStatus | null;
            riderProfileId: string | null;
            isTerminal: boolean;
        } | null =
            synced.delivery || synced.isTerminal
                ? {
                      deliveryStatus: synced.delivery?.status ?? null,
                      riderProfileId: synced.riderProfileId,
                      isTerminal: synced.isTerminal
                  }
                : null;

        // Restore finite stock quantities atomically when rejecting or cancelling.
        // Items are already sorted by menuItemId for consistent lock ordering.
        if (RESTOCKING_TARGET_STATUSES.has(targetStatus)) {
            let restoredAnyFiniteStock = false;

            for (const item of currentOrder.items) {
                const rows = await tx.$queryRaw<Array<{ id: string }>>`
                    UPDATE "menu_items"
                    SET "stockQuantity" = "stockQuantity" + ${item.quantity}::integer,
                        "updatedAt" = NOW()
                    WHERE "id" = ${item.menuItemId}::uuid
                      AND "stockQuantity" IS NOT NULL
                    RETURNING "id"
                `;
                if (rows.length > 0) {
                    restoredAnyFiniteStock = true;
                }
            }

            if (restoredAnyFiniteStock) {
                restockedRestaurantId = currentOrder.restaurantId;
            }
        }

        const orderDetail = await tx.order.findUniqueOrThrow({
            where: { id: orderId },
            select: ORDER_DETAIL_SELECT
        });

        return {
            updatedOrder: orderDetail,
            deliverySyncOutcome: syncOutcome
        };
    });

    if (restockedRestaurantId) {
        await invalidateRestaurantMenuCache(restockedRestaurantId);
    }

    if (deliverySyncOutcome) {
        await publishDeliveryLifecycleUpdateSafely({
            orderId,
            orderStatus: targetStatus,
            deliveryStatus: deliverySyncOutcome.deliveryStatus,
            riderProfileId: deliverySyncOutcome.riderProfileId,
            isTerminal: deliverySyncOutcome.isTerminal
        });
    }

    logger.info(
        {
            orderId,
            newStatus: targetStatus,
            actorId: actor.id,
            actorRole: actor.role
        },
        "Order status transitioned"
    );

    return updatedOrder;
}

/**
 * Transaction-safe order confirmation invoked by the Payments module after a
 * verified payment succeeds. Reuses the Orders state machine transition rules
 * and optimistic CAS update without duplicating order lifecycle logic.
 *
 * Caller SHOULD already hold a FOR UPDATE lock on the `orders` row.
 */
export async function confirmOrderOnPaymentInTx(
    tx: Prisma.TransactionClient,
    params: {
        orderId: string;
        paymentId: string;
        provider: string;
        providerReference: string;
        note?: string | null;
    }
): Promise<{
    id: string;
    status: OrderStatus;
    customerId: string;
    totalAmountPaise: number;
}> {
    const { orderId, paymentId, provider, providerReference, note = null } = params;

    const currentOrder = await tx.order.findUnique({
        where: { id: orderId },
        select: {
            id: true,
            status: true,
            customerId: true,
            totalAmountPaise: true
        }
    });

    if (!currentOrder) {
        throw new AppError(404, "Order not found", ORDER_ERROR_CODES.ORDER_NOT_FOUND);
    }

    const rule = getTransitionRule(currentOrder.status, OrderStatus.CONFIRMED);
    if (!rule) {
        throw new AppError(
            409,
            `Invalid order status transition from ${currentOrder.status} to ${OrderStatus.CONFIRMED}`,
            ORDER_ERROR_CODES.INVALID_STATUS_TRANSITION,
            {
                orderId: currentOrder.id,
                currentStatus: currentOrder.status,
                targetStatus: OrderStatus.CONFIRMED
            }
        );
    }

    const updated = await tx.order.updateMany({
        where: {
            id: orderId,
            status: currentOrder.status
        },
        data: {
            status: OrderStatus.CONFIRMED
        }
    });

    if (updated.count !== 1) {
        throw new AppError(
            409,
            "Order status was modified concurrently. Please refresh and retry.",
            ORDER_ERROR_CODES.ORDER_STATUS_CONFLICT
        );
    }

    await tx.orderStatusHistory.create({
        data: {
            orderId,
            previousStatus: currentOrder.status,
            newStatus: OrderStatus.CONFIRMED,
            // OrderStatusHistory.changedBy is a non-null FK to users.id; attribute
            // the verified payment confirmation to the paying customer with audit note.
            changedBy: currentOrder.customerId,
            note:
                note ??
                `Order confirmed via ${provider} payment ${paymentId} (ref: ${providerReference})`
        }
    });

    return {
        id: currentOrder.id,
        status: OrderStatus.CONFIRMED,
        customerId: currentOrder.customerId,
        totalAmountPaise: currentOrder.totalAmountPaise
    };
}

export async function assignRiderToOrder(
    orderId: string,
    riderId: string,
    actor: OrderActor
): Promise<OrderDetail> {
    const rider = await prisma.user.findUnique({
        where: { id: riderId },
        select: { id: true, role: true, status: true }
    });

    if (!rider || rider.role !== Role.RIDER || rider.status !== UserStatus.ACTIVE) {
        throw new AppError(
            400,
            "Rider must be an active user with RIDER role",
            ORDER_ERROR_CODES.INVALID_RIDER
        );
    }

    const terminalStatuses = Array.from(TERMINAL_ORDER_STATUSES);

    const { updatedOrder, assignedDeliveryMeta } = await prisma.$transaction(async (tx) => {
        // Consistent lock order: orders -> rider_profiles -> deliveries
        const orderRows = await tx.$queryRaw<Array<{ id: string; status: OrderStatus }>>`
            SELECT id, status FROM orders WHERE id = ${orderId}::uuid FOR UPDATE
        `;
        if (orderRows.length === 0) {
            throw new AppError(404, "Order not found", ORDER_ERROR_CODES.ORDER_NOT_FOUND);
        }
        const currentOrder = orderRows[0];

        if (TERMINAL_ORDER_STATUSES.has(currentOrder.status)) {
            throw new AppError(
                409,
                `Cannot assign a rider to an order in ${currentOrder.status} status`,
                ORDER_ERROR_CODES.RIDER_ASSIGNMENT_NOT_ALLOWED
            );
        }

        const riderProfileRows = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM rider_profiles WHERE "userId" = ${riderId}::uuid FOR UPDATE
        `;
        const riderProfileId = riderProfileRows[0]?.id ?? null;

        const updated = await tx.order.updateMany({
            where: {
                id: orderId,
                status: { notIn: terminalStatuses }
            },
            data: { riderId }
        });

        if (updated.count !== 1) {
            throw new AppError(
                409,
                "Order status was modified concurrently. Please refresh and retry.",
                ORDER_ERROR_CODES.ORDER_STATUS_CONFLICT
            );
        }

        let deliveryMeta: {
            riderProfileId: string | null;
            previousRiderProfileId: string | null;
            orderStatus: OrderStatus;
            deliveryStatus: DeliveryStatus | null;
        } | null = null;

        if (riderProfileId) {
            const { delivery, previousRiderProfileId } = await ensureDeliveryAssignedInTx(tx, {
                orderId,
                riderUserId: riderId,
                riderProfileId
            });
            deliveryMeta = {
                riderProfileId,
                previousRiderProfileId,
                orderStatus: currentOrder.status,
                deliveryStatus: delivery.status
            };
        }

        await tx.orderStatusHistory.create({
            data: {
                orderId,
                previousStatus: currentOrder.status,
                newStatus: currentOrder.status,
                changedBy: actor.id,
                note: `Assigned rider ${riderId}`
            }
        });

        const orderDetail = await tx.order.findUniqueOrThrow({
            where: { id: orderId },
            select: ORDER_DETAIL_SELECT
        });

        return {
            updatedOrder: orderDetail,
            assignedDeliveryMeta: deliveryMeta
        };
    });

    if (assignedDeliveryMeta) {
        await publishDeliveryLifecycleUpdateSafely({
            orderId,
            orderStatus: assignedDeliveryMeta.orderStatus,
            deliveryStatus: assignedDeliveryMeta.deliveryStatus,
            riderProfileId: assignedDeliveryMeta.riderProfileId,
            previousRiderProfileId: assignedDeliveryMeta.previousRiderProfileId,
            isTerminal: false
        });
    }

    logger.info({ orderId, riderId, assignedBy: actor.id }, "Rider assigned to order");
    return updatedOrder;
}

function buildOrderScopeWhere(actor: OrderActor): Prisma.OrderWhereInput {
    switch (actor.role) {
        case Role.ADMIN:
            return {};
        case Role.CUSTOMER:
            return { customerId: actor.id };
        case Role.RESTAURANT:
            return { restaurant: { ownerId: actor.id } };
        case Role.RIDER:
            return { riderId: actor.id };
    }
}

export async function listOrders(
    actor: OrderActor,
    query: ListOrdersQuery
): Promise<PaginatedOrders> {
    const where: Prisma.OrderWhereInput = {
        ...buildOrderScopeWhere(actor),
        ...(query.status !== undefined ? { status: query.status } : {}),
        ...(query.restaurantId !== undefined ? { restaurantId: query.restaurantId } : {})
    };

    const skip = (query.page - 1) * query.limit;

    const [rows, total] = await Promise.all([
        prisma.order.findMany({
            where,
            select: ORDER_SUMMARY_SELECT,
            orderBy: [{ createdAt: "desc" }, { id: "asc" }],
            skip,
            take: query.limit
        }),
        prisma.order.count({ where })
    ]);

    const items = rows.map(({ _count, ...row }) => ({
        ...row,
        itemCount: _count.items
    }));

    return {
        items,
        pagination: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages: Math.ceil(total / query.limit)
        }
    };
}

export async function getOrderById(
    orderId: string,
    actor: OrderActor
): Promise<OrderDetail> {
    const row = await prisma.order.findUnique({
        where: { id: orderId },
        select: {
            ...ORDER_DETAIL_SELECT,
            restaurant: {
                select: {
                    ownerId: true
                }
            }
        }
    });

    if (!row) {
        throw new AppError(404, "Order not found", ORDER_ERROR_CODES.ORDER_NOT_FOUND);
    }

    const canView =
        actor.role === Role.ADMIN ||
        (actor.role === Role.CUSTOMER && row.customerId === actor.id) ||
        (actor.role === Role.RESTAURANT && row.restaurant.ownerId === actor.id) ||
        (actor.role === Role.RIDER && row.riderId !== null && row.riderId === actor.id);

    if (!canView) {
        logger.warn(
            { orderId, actorId: actor.id, actorRole: actor.role },
            "Security event: unauthorized order read attempt"
        );
        throw new AppError(
            403,
            "You do not have permission to view this order",
            ORDER_ERROR_CODES.ORDER_FORBIDDEN
        );
    }

    const { restaurant: _restaurant, ...order } = row;
    return order;
}
