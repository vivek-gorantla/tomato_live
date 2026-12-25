import { redis } from "../../config/redis.js";
import { logger } from "../../config/logger.js";
import { PAYMENT_REDIS_CHANNELS } from "./payment.constants.js";

export interface OutboxOrderConfirmedEvent {
    id: string;
    eventType: string;
    aggregateId: string;
    payload: unknown;
}

/**
 * Publishes payment-domain outbox events through the project's existing Redis
 * Pub/Sub infrastructure with a stable `eventId` envelope so downstream
 * consumers can safely deduplicate at-least-once deliveries.
 */
export async function publishPaymentOutboxEvent(
    event: OutboxOrderConfirmedEvent
): Promise<void> {
    const envelope = JSON.stringify({
        eventId: event.id,
        eventType: event.eventType,
        aggregateId: event.aggregateId,
        payload: event.payload,
        publishedAt: new Date().toISOString()
    });

    await redis.publish(PAYMENT_REDIS_CHANNELS.ORDER_EVENTS, envelope);

    logger.info(
        {
            outboxEventId: event.id,
            eventType: event.eventType,
            aggregateId: event.aggregateId,
            channel: PAYMENT_REDIS_CHANNELS.ORDER_EVENTS
        },
        "Published payment outbox event"
    );
}
