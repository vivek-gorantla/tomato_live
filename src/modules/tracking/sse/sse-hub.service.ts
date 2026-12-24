import type { Response } from "express";
import type { Redis } from "ioredis";
import { redis } from "../../../config/redis.js";
import { logger } from "../../../config/logger.js";
import { AppError } from "../../../shared/errors/app-error.js";
import {
    TRACKING_CONFIG,
    TRACKING_ERROR_CODES,
    TRACKING_REDIS_KEYS
} from "../tracking.constants.js";
import type { SseEventType, TrackingStreamEvent } from "../tracking.types.js";

interface ActiveClient {
    id: string;
    userId: string;
    orderId: string;
    res: Response;
    keepAliveTimer: NodeJS.Timeout;
    closed: boolean;
}

const CHANNEL_PREFIX = "tracking:channel:order:";

function formatSseFrame(event: TrackingStreamEvent): string {
    return `id: ${event.id}\nevent: ${event.event}\ndata: ${JSON.stringify(event.data)}\n\n`;
}

export class SseHub {
    private subscriber: Redis | null = null;
    private readonly clientsByOrder = new Map<string, Set<ActiveClient>>();
    private readonly clientCountByUser = new Map<string, number>();
    private readonly pendingSubscriptions = new Map<string, Promise<void>>();
    private closing = false;

    private async ensureSubscriber(): Promise<Redis> {
        if (this.subscriber) {
            return this.subscriber;
        }

        const sub = redis.duplicate();
        sub.on("error", (err) => {
            logger.error({ err }, "Tracking SSE Redis subscriber error");
        });
        sub.on("message", (channel: string, message: string) => {
            this.handleRedisMessage(channel, message);
        });
        sub.on("ready", () => {
            // Re-subscribe active channels automatically after Redis reconnects.
            const channels = Array.from(this.clientsByOrder.keys()).map((orderId) =>
                TRACKING_REDIS_KEYS.orderChannel(orderId)
            );
            if (channels.length > 0 && !this.closing) {
                sub.subscribe(...channels).catch((err) => {
                    logger.error(
                        { err, channelCount: channels.length },
                        "Failed to resubscribe SSE channels after Redis reconnect"
                    );
                });
            }
        });

        await sub.connect();
        this.subscriber = sub;
        return sub;
    }

    private handleRedisMessage(channel: string, rawMessage: string): void {
        if (!channel.startsWith(CHANNEL_PREFIX)) {
            return;
        }
        const orderId = channel.slice(CHANNEL_PREFIX.length);
        const clients = this.clientsByOrder.get(orderId);
        if (!clients || clients.size === 0) {
            return;
        }

        let parsed: TrackingStreamEvent;
        try {
            parsed = JSON.parse(rawMessage) as TrackingStreamEvent;
        } catch (err) {
            logger.warn({ err, channel }, "Ignoring malformed tracking Pub/Sub message");
            return;
        }

        const frame = formatSseFrame(parsed);
        const shouldCloseStream = parsed.event === "tracking.completed";

        for (const client of Array.from(clients)) {
            this.writeFrame(client, frame);
            if (shouldCloseStream) {
                this.closeClient(client, true);
            }
        }
    }

    private writeFrame(client: ActiveClient, chunk: string): boolean {
        if (client.closed || client.res.writableEnded || client.res.destroyed) {
            this.closeClient(client, false);
            return false;
        }

        try {
            const ok = client.res.write(chunk);
            if (!ok) {
                logger.debug(
                    { clientId: client.id, orderId: client.orderId },
                    "SSE client socket applying backpressure"
                );
            }
            return true;
        } catch (err) {
            logger.debug(
                { err, clientId: client.id, orderId: client.orderId },
                "Failed writing SSE frame; closing client"
            );
            this.closeClient(client, false);
            return false;
        }
    }

    public assertConnectionLimits(userId: string, orderId: string): void {
        const userCount = this.clientCountByUser.get(userId) ?? 0;
        if (userCount >= TRACKING_CONFIG.SSE_MAX_CONNECTIONS_PER_USER) {
            throw new AppError(
                429,
                "Too many concurrent tracking streams for this user",
                TRACKING_ERROR_CODES.SSE_CONNECTION_LIMIT_EXCEEDED
            );
        }

        const orderCount = this.clientsByOrder.get(orderId)?.size ?? 0;
        if (orderCount >= TRACKING_CONFIG.SSE_MAX_CONNECTIONS_PER_ORDER) {
            throw new AppError(
                429,
                "Too many concurrent tracking streams for this order",
                TRACKING_ERROR_CODES.SSE_CONNECTION_LIMIT_EXCEEDED
            );
        }
    }

    public async registerClient(params: {
        id: string;
        userId: string;
        orderId: string;
        res: Response;
    }): Promise<ActiveClient> {
        const { id, userId, orderId, res } = params;
        this.assertConnectionLimits(userId, orderId);

        const sub = await this.ensureSubscriber();
        let clients = this.clientsByOrder.get(orderId);

        if (!clients) {
            clients = new Set<ActiveClient>();
            this.clientsByOrder.set(orderId, clients);

            const channel = TRACKING_REDIS_KEYS.orderChannel(orderId);
            const subPromise = sub.subscribe(channel).then(() => undefined);
            this.pendingSubscriptions.set(orderId, subPromise);
            try {
                await subPromise;
            } catch (err) {
                this.clientsByOrder.delete(orderId);
                throw err;
            } finally {
                if (this.pendingSubscriptions.get(orderId) === subPromise) {
                    this.pendingSubscriptions.delete(orderId);
                }
            }
        } else {
            const pending = this.pendingSubscriptions.get(orderId);
            if (pending) {
                await pending;
            }
        }

        const keepAliveTimer = setInterval(() => {
            this.writeFrame(client, ": keep-alive\n\n");
        }, TRACKING_CONFIG.SSE_KEEP_ALIVE_INTERVAL_MS);
        keepAliveTimer.unref?.();

        const client: ActiveClient = {
            id,
            userId,
            orderId,
            res,
            keepAliveTimer,
            closed: false
        };

        clients.add(client);
        this.clientCountByUser.set(userId, (this.clientCountByUser.get(userId) ?? 0) + 1);

        return client;
    }

    public sendEvent(client: ActiveClient, event: TrackingStreamEvent): boolean {
        return this.writeFrame(client, formatSseFrame(event));
    }

    public closeClient(client: ActiveClient, endResponse: boolean): void {
        if (client.closed) {
            return;
        }
        client.closed = true;
        clearInterval(client.keepAliveTimer);

        const clients = this.clientsByOrder.get(client.orderId);
        if (clients) {
            clients.delete(client);
            if (clients.size === 0) {
                this.clientsByOrder.delete(client.orderId);
                if (this.subscriber && !this.closing) {
                    const channel = TRACKING_REDIS_KEYS.orderChannel(client.orderId);
                    this.subscriber.unsubscribe(channel).catch((err) => {
                        logger.warn(
                            { err, orderId: client.orderId },
                            "Failed to unsubscribe from empty SSE channel"
                        );
                    });
                }
            }
        }

        const remainingForUser = (this.clientCountByUser.get(client.userId) ?? 1) - 1;
        if (remainingForUser <= 0) {
            this.clientCountByUser.delete(client.userId);
        } else {
            this.clientCountByUser.set(client.userId, remainingForUser);
        }

        if (endResponse && !client.res.writableEnded && !client.res.destroyed) {
            try {
                client.res.end();
            } catch {
                // Ignore socket already closed errors during teardown.
            }
        }
    }

    public async shutdown(): Promise<void> {
        this.closing = true;
        for (const clients of this.clientsByOrder.values()) {
            for (const client of Array.from(clients)) {
                this.closeClient(client, true);
            }
        }
        this.clientsByOrder.clear();
        this.clientCountByUser.clear();
        this.pendingSubscriptions.clear();

        if (this.subscriber) {
            const sub = this.subscriber;
            this.subscriber = null;
            try {
                await sub.quit();
            } catch {
                sub.disconnect();
            }
        }
        this.closing = false;
    }
}

export const sseHub = new SseHub();

export async function publishTrackingEvent<TPayload extends Record<string, unknown>>(params: {
    orderId: string;
    event: SseEventType;
    payload: TPayload;
    emittedAt?: Date;
}): Promise<TrackingStreamEvent<TPayload> | null> {
    const { orderId, event, payload, emittedAt = new Date() } = params;

    try {
        const seqKey = TRACKING_REDIS_KEYS.orderSeq(orderId);
        const eventsKey = TRACKING_REDIS_KEYS.orderEvents(orderId);
        const channel = TRACKING_REDIS_KEYS.orderChannel(orderId);

        const seq = await redis.incr(seqKey);
        const streamEvent: TrackingStreamEvent<TPayload> = {
            id: String(seq),
            seq,
            event,
            orderId,
            data: payload,
            emittedAt: emittedAt.toISOString()
        };

        const serialized = JSON.stringify(streamEvent);
        const pipeline = redis.pipeline();
        pipeline.expire(seqKey, TRACKING_CONFIG.ORDER_SEQ_TTL_SECONDS);
        pipeline.lpush(eventsKey, serialized);
        pipeline.ltrim(eventsKey, 0, TRACKING_CONFIG.ORDER_EVENTS_MAX_LENGTH - 1);
        pipeline.expire(eventsKey, TRACKING_CONFIG.ORDER_EVENTS_TTL_SECONDS);
        pipeline.publish(channel, serialized);
        await pipeline.exec();

        return streamEvent;
    } catch (error) {
        logger.warn(
            { err: error, orderId, event },
            "Best-effort tracking event publish failed"
        );
        return null;
    }
}

export async function getBufferedTrackingEventsAfter(
    orderId: string,
    lastEventId: number
): Promise<{ events: TrackingStreamEvent[]; gapDetected: boolean }> {
    try {
        const rawList = await redis.lrange(
            TRACKING_REDIS_KEYS.orderEvents(orderId),
            0,
            TRACKING_CONFIG.ORDER_EVENTS_MAX_LENGTH - 1
        );

        if (rawList.length === 0) {
            return { events: [], gapDetected: true };
        }

        const parsed: TrackingStreamEvent[] = [];
        for (const item of rawList) {
            try {
                parsed.push(JSON.parse(item) as TrackingStreamEvent);
            } catch {
                // Skip malformed entries
            }
        }

        if (parsed.length === 0) {
            return { events: [], gapDetected: true };
        }

        // List is stored newest-first (LPUSH); reverse to ascending seq order.
        parsed.reverse();
        const oldestSeq = parsed[0].seq;
        const newestSeq = parsed[parsed.length - 1].seq;

        if (lastEventId >= newestSeq) {
            return { events: [], gapDetected: false };
        }

        // If client missed events older than our capped buffer, force a fresh snapshot.
        if (lastEventId < oldestSeq - 1) {
            return { events: [], gapDetected: true };
        }

        return {
            events: parsed.filter((ev) => ev.seq > lastEventId),
            gapDetected: false
        };
    } catch (error) {
        logger.warn(
            { err: error, orderId, lastEventId },
            "Failed reading buffered tracking events; falling back to snapshot"
        );
        return { events: [], gapDetected: true };
    }
}
