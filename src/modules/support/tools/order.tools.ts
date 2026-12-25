import { prisma } from "../../../config/database.js";
import { OrderStatus } from "../../../generated/prisma/enums.js";
import { DELAY_SLA_CONFIG } from "../support.constants.js";
import type { ToolExecutionContext, ToolExecutionOutput } from "./support.tools.js";

function findFirstTimestampForStatus(
    history: Array<{ newStatus: OrderStatus; createdAt: Date }>,
    status: OrderStatus
): Date | null {
    const match = history.find((entry) => entry.newStatus === status);
    return match?.createdAt ?? null;
}

function diffMinutes(from: Date, to: Date): number {
    return Math.max(0, Math.round((to.getTime() - from.getTime()) / 60_000));
}

export async function getOrderDetailsTool(
    context: ToolExecutionContext
): Promise<ToolExecutionOutput> {
    const order = await prisma.order.findFirst({
        where: {
            id: context.orderId,
            customerId: context.customerId
        },
        select: {
            id: true,
            status: true,
            totalAmountPaise: true,
            rejectionReason: true,
            cancellationReason: true,
            createdAt: true,
            updatedAt: true,
            restaurant: {
                select: {
                    name: true
                }
            },
            items: {
                orderBy: { menuItemId: "asc" },
                select: {
                    itemName: true,
                    quantity: true
                }
            }
        }
    });

    if (!order) {
        return {
            sources: [],
            unavailableData: ["order_details"],
            data: {
                available: false,
                reason: "ORDER_NOT_FOUND"
            }
        };
    }

    return {
        sources: ["order_status"],
        unavailableData: [],
        data: {
            available: true,
            orderId: order.id,
            status: order.status,
            restaurantName: order.restaurant.name,
            itemCount: order.items.reduce((sum, item) => sum + item.quantity, 0),
            items: order.items.map((item) => ({
                name: item.itemName,
                quantity: item.quantity
            })),
            totalAmountPaise: order.totalAmountPaise,
            rejectionReason: order.rejectionReason,
            cancellationReason: order.cancellationReason,
            createdAt: order.createdAt.toISOString(),
            updatedAt: order.updatedAt.toISOString()
        }
    };
}

export async function getOrderTimelineTool(
    context: ToolExecutionContext,
    now: Date = new Date()
): Promise<ToolExecutionOutput> {
    const order = await prisma.order.findFirst({
        where: {
            id: context.orderId,
            customerId: context.customerId
        },
        select: {
            id: true,
            status: true,
            createdAt: true,
            updatedAt: true,
            statusHistory: {
                orderBy: { createdAt: "asc" },
                select: {
                    previousStatus: true,
                    newStatus: true,
                    createdAt: true
                }
            },
            delivery: {
                select: {
                    assignedAt: true,
                    arrivedAtRestaurantAt: true,
                    pickedUpAt: true,
                    deliveredAt: true,
                    cancelledAt: true
                }
            }
        }
    });

    if (!order) {
        return {
            sources: [],
            unavailableData: ["order_timeline"],
            data: {
                available: false,
                reason: "ORDER_NOT_FOUND"
            }
        };
    }

    const placedAt = findFirstTimestampForStatus(order.statusHistory, OrderStatus.PLACED) ?? order.createdAt;
    const confirmedAt = findFirstTimestampForStatus(order.statusHistory, OrderStatus.CONFIRMED);
    const preparingAt = findFirstTimestampForStatus(order.statusHistory, OrderStatus.PREPARING);
    const readyForPickupAt = findFirstTimestampForStatus(order.statusHistory, OrderStatus.READY_FOR_PICKUP);
    const outForDeliveryAt = findFirstTimestampForStatus(order.statusHistory, OrderStatus.OUT_FOR_DELIVERY);
    const deliveredAt = findFirstTimestampForStatus(order.statusHistory, OrderStatus.DELIVERED);
    const cancelledAt = findFirstTimestampForStatus(order.statusHistory, OrderStatus.CANCELLED);
    const rejectedAt = findFirstTimestampForStatus(order.statusHistory, OrderStatus.REJECTED);

    const lastTransition = order.statusHistory[order.statusHistory.length - 1]?.createdAt ?? order.createdAt;
    const expectedPreparationMinutes = DELAY_SLA_CONFIG.EXPECTED_PREPARATION_MINUTES;

    const prepStart = preparingAt ?? confirmedAt;
    let preparationElapsedMinutes: number | null = null;
    let preparationOverdueMinutes: number | null = null;

    if (prepStart) {
        const prepEnd = readyForPickupAt ?? (order.status === OrderStatus.PREPARING || order.status === OrderStatus.CONFIRMED ? now : null);
        if (prepEnd) {
            preparationElapsedMinutes = diffMinutes(prepStart, prepEnd);
            preparationOverdueMinutes = Math.max(0, preparationElapsedMinutes - expectedPreparationMinutes);
        }
    }

    const assignmentStart = readyForPickupAt;
    const assignedAt = order.delivery?.assignedAt ?? null;
    let riderAssignmentWaitMinutes: number | null = null;
    if (assignmentStart) {
        const assignmentEnd = assignedAt ?? (order.status === OrderStatus.READY_FOR_PICKUP ? now : null);
        if (assignmentEnd) {
            riderAssignmentWaitMinutes = diffMinutes(assignmentStart, assignmentEnd);
        }
    }

    const unavailableData: string[] = [];
    if (!prepStart) {
        unavailableData.push("preparation_start_timestamp");
    }

    return {
        sources: ["order_timeline"],
        unavailableData,
        data: {
            available: true,
            orderId: order.id,
            orderStatus: order.status,
            createdAt: placedAt.toISOString(),
            confirmedAt: confirmedAt?.toISOString() ?? null,
            preparingAt: preparingAt?.toISOString() ?? null,
            readyForPickupAt: readyForPickupAt?.toISOString() ?? null,
            riderAssignedAt: assignedAt?.toISOString() ?? null,
            arrivedAtRestaurantAt: order.delivery?.arrivedAtRestaurantAt?.toISOString() ?? null,
            pickedUpAt: order.delivery?.pickedUpAt?.toISOString() ?? null,
            outForDeliveryAt: outForDeliveryAt?.toISOString() ?? null,
            deliveredAt: (deliveredAt ?? order.delivery?.deliveredAt)?.toISOString() ?? null,
            cancelledAt: (cancelledAt ?? order.delivery?.cancelledAt)?.toISOString() ?? null,
            rejectedAt: rejectedAt?.toISOString() ?? null,
            elapsedMinutesSincePlaced: diffMinutes(placedAt, deliveredAt ?? cancelledAt ?? rejectedAt ?? now),
            elapsedMinutesInCurrentStage: diffMinutes(lastTransition, now),
            expectedPreparationMinutes,
            preparationElapsedMinutes,
            preparationOverdueMinutes,
            expectedRiderAssignmentMinutes: DELAY_SLA_CONFIG.EXPECTED_RIDER_ASSIGNMENT_MINUTES,
            riderAssignmentWaitMinutes,
            dispatchedAt: readyForPickupAt?.toISOString() ?? null
        }
    };
}
