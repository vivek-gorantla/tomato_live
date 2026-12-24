import {
    DeliveryOfferStatus,
    OrderStatus,
    OutboxStatus
} from "../../../generated/prisma/enums.js";
import { prisma } from "../../../config/database.js";
import { logger } from "../../../config/logger.js";
import {
    DISPATCH_EVENTS,
    DISPATCH_RETRY_CONFIG
} from "../dispatch.constants.js";
import { expireDeliveryOffer } from "../delivery-offer.service.js";
import {
    enqueueDispatchOrder,
    getDispatchQueue
} from "../queues/dispatch.queue.js";

const RECONCILE_BATCH_SIZE = 100;

export async function runReconciliationSweep(now: Date = new Date()): Promise<{
    expiredOffersProcessed: number;
    ordersRequeued: number;
}> {
    let expiredOffersProcessed = 0;
    let ordersRequeued = 0;

    // 1. Recover any overdue PENDING offers whose delayed expiry job was missed or failed.
    const overdueOffers = await prisma.deliveryOffer.findMany({
        where: {
            status: DeliveryOfferStatus.PENDING,
            expiresAt: { lte: now }
        },
        select: { id: true },
        orderBy: { expiresAt: "asc" },
        take: RECONCILE_BATCH_SIZE
    });

    for (const offer of overdueOffers) {
        const result = await expireDeliveryOffer(offer.id);
        if (result.expired) {
            expiredOffersProcessed += 1;
        }
    }

    // 2. Recover unassigned READY_FOR_PICKUP orders with no active offer and no pending outbox event.
    const graceCutoff = new Date(
        now.getTime() - DISPATCH_RETRY_CONFIG.RECONCILE_ORDER_GRACE_MS
    );

    const stuckOrders = await prisma.order.findMany({
        where: {
            status: OrderStatus.READY_FOR_PICKUP,
            riderId: null,
            updatedAt: { lte: graceCutoff },
            deliveryOffers: {
                none: {
                    status: DeliveryOfferStatus.PENDING,
                    expiresAt: { gt: now }
                }
            }
        },
        select: { id: true },
        orderBy: { updatedAt: "asc" },
        take: RECONCILE_BATCH_SIZE
    });

    if (stuckOrders.length > 0) {
        const stuckIds = stuckOrders.map((o) => o.id);
        const pendingEvents = await prisma.outboxEvent.findMany({
            where: {
                aggregateId: { in: stuckIds },
                status: OutboxStatus.PENDING,
                eventType: {
                    in: [
                        DISPATCH_EVENTS.ORDER_READY_FOR_PICKUP,
                        DISPATCH_EVENTS.REDISPATCH_ORDER
                    ]
                }
            },
            select: { aggregateId: true }
        });
        const hasPendingOutbox = new Set(pendingEvents.map((e) => e.aggregateId));

        // Avoid resetting backoff when a dispatch job is already queued/delayed in BullMQ.
        const queuedJobs = await getDispatchQueue().getJobs([
            "waiting",
            "delayed",
            "active",
            "prioritized"
        ]);
        const hasQueuedDispatchJob = new Set(
            queuedJobs
                .map((job) => job?.data?.orderId)
                .filter((id): id is string => typeof id === "string")
        );

        const timeBucket = Math.floor(
            now.getTime() / DISPATCH_RETRY_CONFIG.RECONCILE_INTERVAL_MS
        );

        for (const order of stuckOrders) {
            if (hasPendingOutbox.has(order.id) || hasQueuedDispatchJob.has(order.id)) {
                continue;
            }
            await enqueueDispatchOrder(order.id, {
                jobId: `reconcile-${order.id}-${timeBucket}`
            });
            ordersRequeued += 1;
        }
    }

    if (expiredOffersProcessed > 0 || ordersRequeued > 0) {
        logger.info(
            { expiredOffersProcessed, ordersRequeued },
            "Dispatch reconciliation sweep recovered items"
        );
    }

    return { expiredOffersProcessed, ordersRequeued };
}

export function startReconcileWorker(
    intervalMs: number = DISPATCH_RETRY_CONFIG.RECONCILE_INTERVAL_MS
): { stop: () => Promise<void> } {
    let stopped = false;
    let running = false;

    const timer = setInterval(() => {
        if (stopped || running) {
            return;
        }
        running = true;
        runReconciliationSweep()
            .catch((err) => {
                logger.error({ err }, "Dispatch reconciliation sweep failed");
            })
            .finally(() => {
                running = false;
            });
    }, intervalMs);

    return {
        async stop() {
            stopped = true;
            clearInterval(timer);
        }
    };
}
