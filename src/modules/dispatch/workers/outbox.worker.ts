import { OutboxStatus } from "../../../generated/prisma/enums.js";
import { prisma } from "../../../config/database.js";
import { logger } from "../../../config/logger.js";
import {
    DISPATCH_EVENTS,
    DISPATCH_RETRY_CONFIG
} from "../dispatch.constants.js";
import { TRACKING_EVENTS } from "../../tracking/tracking.constants.js";
import { PAYMENT_EVENTS } from "../../payments/payment.constants.js";
import { publishPaymentOutboxEvent } from "../../payments/payment-events.publisher.js";
import { enqueueDispatchOrder } from "../queues/dispatch.queue.js";
import { enqueueOfferExpiry } from "../queues/expiry.queue.js";

interface ClaimedOutboxEvent {
    id: string;
    eventType: string;
    aggregateId: string;
    payload: unknown;
    attempts: number;
}

const OUTBOX_LEASE_MS = 30_000;

export async function publishOutboxEvent(event: ClaimedOutboxEvent): Promise<void> {
    const payload = (event.payload ?? {}) as Record<string, unknown>;

    switch (event.eventType) {
        case DISPATCH_EVENTS.ORDER_READY_FOR_PICKUP:
        case DISPATCH_EVENTS.REDISPATCH_ORDER: {
            const orderId =
                typeof payload.orderId === "string" ? payload.orderId : event.aggregateId;
            await enqueueDispatchOrder(orderId, {
                jobId: `outbox-${event.id}`
            });
            return;
        }
        case DISPATCH_EVENTS.OFFER_CREATED: {
            const offerId =
                typeof payload.offerId === "string" ? payload.offerId : event.aggregateId;
            const expiresAtRaw =
                typeof payload.expiresAt === "string" ? payload.expiresAt : null;
            if (!expiresAtRaw) {
                throw new Error(`OFFER_CREATED event ${event.id} is missing expiresAt`);
            }
            const expiresAt = new Date(expiresAtRaw);
            if (Number.isNaN(expiresAt.getTime())) {
                throw new Error(`OFFER_CREATED event ${event.id} has invalid expiresAt`);
            }
            await enqueueOfferExpiry(offerId, expiresAt);
            return;
        }
        case PAYMENT_EVENTS.ORDER_CONFIRMED: {
            await publishPaymentOutboxEvent(event);
            return;
        }
        case TRACKING_EVENTS.DELIVERY_ASSIGNED:
        case TRACKING_EVENTS.DELIVERY_ARRIVED_RESTAURANT:
        case TRACKING_EVENTS.DELIVERY_PICKED_UP:
        case TRACKING_EVENTS.DELIVERY_DELIVERED:
        case TRACKING_EVENTS.DELIVERY_CANCELLED: {
            // Real-time SSE publishing runs immediately post-commit; outbox keeps a durable
            // audit trail for future downstream consumers (notifications, analytics).
            logger.debug(
                { outboxEventId: event.id, eventType: event.eventType, aggregateId: event.aggregateId },
                "Acknowledged tracking outbox event"
            );
            return;
        }
        default:
            throw new Error(`Unsupported outbox event type: ${event.eventType}`);
    }
}

export async function processOutboxBatch(
    batchSize: number = DISPATCH_RETRY_CONFIG.OUTBOX_BATCH_SIZE
): Promise<{ claimed: number; published: number; failed: number }> {
    const leaseUntil = new Date(Date.now() + OUTBOX_LEASE_MS);

    // Claim rows with FOR UPDATE SKIP LOCKED and bump availableAt as a short lease
    // so concurrent outbox workers never double-publish while talking to Redis.
    const claimedEvents = await prisma.$transaction(async (tx) => {
        return tx.$queryRaw<ClaimedOutboxEvent[]>`
            WITH candidates AS (
                SELECT id
                FROM outbox_events
                WHERE status = 'PENDING'::"OutboxStatus"
                  AND "availableAt" <= NOW()
                ORDER BY "createdAt" ASC
                LIMIT ${batchSize}
                FOR UPDATE SKIP LOCKED
            )
            UPDATE outbox_events AS e
            SET "attempts" = e."attempts" + 1,
                "availableAt" = ${leaseUntil},
                "updatedAt" = NOW()
            FROM candidates
            WHERE e.id = candidates.id
            RETURNING e.id, e."eventType", e."aggregateId", e.payload, e.attempts
        `;
    });

    if (claimedEvents.length === 0) {
        return { claimed: 0, published: 0, failed: 0 };
    }

    let published = 0;
    let failed = 0;

    for (const event of claimedEvents) {
        try {
            await publishOutboxEvent(event);

            await prisma.outboxEvent.update({
                where: { id: event.id },
                data: {
                    status: OutboxStatus.PUBLISHED,
                    publishedAt: new Date(),
                    lastError: null
                }
            });
            published += 1;
        } catch (error) {
            failed += 1;
            const errorMessage = error instanceof Error ? error.message : String(error);
            const exhausted = event.attempts >= DISPATCH_RETRY_CONFIG.OUTBOX_MAX_ATTEMPTS;

            await prisma.outboxEvent.update({
                where: { id: event.id },
                data: {
                    status: exhausted ? OutboxStatus.FAILED : OutboxStatus.PENDING,
                    availableAt: new Date(
                        Date.now() +
                            DISPATCH_RETRY_CONFIG.OUTBOX_RETRY_DELAY_MS * event.attempts
                    ),
                    lastError: errorMessage.slice(0, 1000)
                }
            });

            logger.error(
                {
                    err: error,
                    outboxEventId: event.id,
                    eventType: event.eventType,
                    attempts: event.attempts,
                    exhausted
                },
                "Failed to publish outbox event"
            );
        }
    }

    logger.debug(
        { claimed: claimedEvents.length, published, failed },
        "Processed outbox event batch"
    );

    return { claimed: claimedEvents.length, published, failed };
}

export function startOutboxWorker(
    pollIntervalMs: number = DISPATCH_RETRY_CONFIG.OUTBOX_POLL_INTERVAL_MS
): { stop: () => Promise<void> } {
    let stopped = false;
    let running = false;

    const timer = setInterval(() => {
        if (stopped || running) {
            return;
        }
        running = true;
        processOutboxBatch()
            .catch((err) => {
                logger.error({ err }, "Outbox polling tick failed");
            })
            .finally(() => {
                running = false;
            });
    }, pollIntervalMs);

    return {
        async stop() {
            stopped = true;
            clearInterval(timer);
        }
    };
}
