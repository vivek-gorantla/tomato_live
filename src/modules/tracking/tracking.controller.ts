import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { redis } from "../../config/redis.js";
import { logger } from "../../config/logger.js";
import { verifyAccessToken } from "../../lib/jwt.js";
import { AppError } from "../../shared/errors/app-error.js";
import { AUTH_ERROR_CODES, REDIS_KEYS } from "../auth/auth.constants.js";
import {
    getDeliveryByOrderId,
    listActiveDeliveriesForRider,
    markArrivedAtRestaurant,
    markOrderDelivered,
    markOrderPickedUp
} from "./delivery.service.js";
import {
    getBufferedTrackingEventsAfter,
    sseHub
} from "./sse/sse-hub.service.js";
import { consumeSseTicket, issueSseTicket } from "./sse/sse-ticket.service.js";
import { SSE_EVENT_TYPES, TRACKING_ERROR_CODES } from "./tracking.constants.js";
import {
    authorizeOrderTrackingAccess,
    getOrderLocationHistory,
    getTrackingSnapshot,
    isTerminalOrderOrDeliveryStatus
} from "./tracking.service.js";
import type {
    DeliveryActionInput,
    LocationHistoryQuery,
    TrackingActor
} from "./tracking.types.js";

function requireActor(req: Request): TrackingActor {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }
    return {
        id: req.user.id,
        role: req.user.role
    };
}

function extractBearerToken(authorizationHeader: string | undefined): string | null {
    if (!authorizationHeader) return null;
    const parts = authorizationHeader.trim().split(/\s+/);
    if (parts.length !== 2 || parts[0].toLowerCase() !== "bearer") {
        return null;
    }
    return parts[1] || null;
}

async function resolveSseActor(
    req: Request,
    orderId: string,
    ticket: string | undefined
): Promise<TrackingActor> {
    const bearer = extractBearerToken(req.get("authorization"));
    if (bearer) {
        const payload = verifyAccessToken(bearer);
        const [sessionRevoked, jtiRevoked] = await redis.mget(
            REDIS_KEYS.revokedSession(payload.sid),
            REDIS_KEYS.revokedJti(payload.jti)
        );
        if (sessionRevoked || jtiRevoked) {
            throw new AppError(401, "Token has been revoked", AUTH_ERROR_CODES.TOKEN_REVOKED);
        }
        return { id: payload.sub, role: payload.role };
    }

    if (ticket) {
        return consumeSseTicket(ticket, orderId);
    }

    throw new AppError(
        401,
        "Authentication token or SSE stream ticket is required",
        AUTH_ERROR_CODES.MISSING_TOKEN
    );
}

export async function listActiveDeliveriesHandler(
    req: Request,
    res: Response
): Promise<void> {
    const deliveries = await listActiveDeliveriesForRider(requireActor(req));
    res.status(200).json({
        success: true,
        data: { deliveries }
    });
}

export async function getDeliveryByOrderIdHandler(
    req: Request,
    res: Response
): Promise<void> {
    const { orderId } = res.locals.params as { orderId: string };
    const delivery = await getDeliveryByOrderId(orderId, requireActor(req));
    res.status(200).json({
        success: true,
        data: { delivery }
    });
}

export async function arriveAtRestaurantHandler(
    req: Request,
    res: Response
): Promise<void> {
    const { orderId } = res.locals.params as { orderId: string };
    const result = await markArrivedAtRestaurant(
        orderId,
        requireActor(req),
        req.body as DeliveryActionInput
    );
    res.status(200).json({
        success: true,
        data: result
    });
}

export async function pickupOrderHandler(req: Request, res: Response): Promise<void> {
    const { orderId } = res.locals.params as { orderId: string };
    const result = await markOrderPickedUp(
        orderId,
        requireActor(req),
        req.body as DeliveryActionInput
    );
    res.status(200).json({
        success: true,
        data: result
    });
}

export async function deliverOrderHandler(req: Request, res: Response): Promise<void> {
    const { orderId } = res.locals.params as { orderId: string };
    const result = await markOrderDelivered(
        orderId,
        requireActor(req),
        req.body as DeliveryActionInput
    );
    res.status(200).json({
        success: true,
        data: result
    });
}

export async function getTrackingSnapshotHandler(
    req: Request,
    res: Response
): Promise<void> {
    const { orderId } = res.locals.params as { orderId: string };
    const snapshot = await getTrackingSnapshot(orderId, requireActor(req));
    res.status(200).json({
        success: true,
        data: snapshot
    });
}

export async function getLocationHistoryHandler(
    req: Request,
    res: Response
): Promise<void> {
    const { orderId } = res.locals.params as { orderId: string };
    const query = res.locals.query as LocationHistoryQuery;
    const history = await getOrderLocationHistory(orderId, requireActor(req), query);
    res.status(200).json({
        success: true,
        data: history
    });
}

export async function createSseTicketHandler(
    req: Request,
    res: Response
): Promise<void> {
    const { orderId } = res.locals.params as { orderId: string };
    const actor = requireActor(req);
    await authorizeOrderTrackingAccess(orderId, actor);
    const issued = await issueSseTicket(actor, orderId);

    res.status(201).json({
        success: true,
        data: issued
    });
}

export async function streamOrderTrackingHandler(
    req: Request,
    res: Response
): Promise<void> {
    const { orderId } = res.locals.params as { orderId: string };
    const query = res.locals.query as { ticket?: string; lastEventId?: string };

    const actor = await resolveSseActor(req, orderId, query.ticket);
    await authorizeOrderTrackingAccess(orderId, actor);

    // Fail before sending SSE headers if connection limits are already hit.
    sseHub.assertConnectionLimits(actor.id, orderId);

    const lastEventHeader = req.get("last-event-id");
    const rawLastEventId = lastEventHeader?.trim() || query.lastEventId;
    const parsedLastEventId =
        rawLastEventId && /^\d+$/.test(rawLastEventId) ? Number(rawLastEventId) : null;

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    req.socket?.setTimeout?.(0);
    res.flushHeaders();

    const clientId = randomUUID();
    let client;
    try {
        // Subscribe BEFORE reading snapshot so events emitted concurrently are never dropped.
        client = await sseHub.registerClient({
            id: clientId,
            userId: actor.id,
            orderId,
            res
        });
    } catch (error) {
        logger.error(
            { err: error, orderId, userId: actor.id },
            "Failed registering SSE tracking client"
        );
        if (!res.writableEnded && !res.destroyed) {
            const payload = JSON.stringify({
                success: false,
                message: "Unable to establish tracking stream",
                code:
                    error instanceof AppError
                        ? error.code
                        : TRACKING_ERROR_CODES.TRACKING_NOT_AVAILABLE
            });
            res.write(`event: error\ndata: ${payload}\n\n`);
            res.end();
        }
        return;
    }

    const onDisconnect = () => {
        sseHub.closeClient(client, false);
    };
    req.on("close", onDisconnect);
    res.on("error", onDisconnect);

    try {
        let sentReplay = false;
        if (parsedLastEventId !== null) {
            const { events, gapDetected } = await getBufferedTrackingEventsAfter(
                orderId,
                parsedLastEventId
            );
            if (!gapDetected && events.length > 0) {
                sentReplay = true;
                for (const ev of events) {
                    sseHub.sendEvent(client, ev);
                    if (ev.event === SSE_EVENT_TYPES.COMPLETED) {
                        sseHub.closeClient(client, true);
                        return;
                    }
                }
            }
        }

        const snapshot = await getTrackingSnapshot(orderId, actor);
        const snapshotEventId = snapshot.lastEventId ?? "0";
        const snapshotSeq = Number(snapshotEventId) || 0;

        if (!sentReplay) {
            sseHub.sendEvent(client, {
                id: snapshotEventId,
                seq: snapshotSeq,
                event: SSE_EVENT_TYPES.SNAPSHOT,
                orderId,
                data: snapshot as unknown as Record<string, unknown>,
                emittedAt: snapshot.updatedAt
            });
        }

        if (isTerminalOrderOrDeliveryStatus(snapshot.orderStatus, snapshot.delivery?.status)) {
            sseHub.sendEvent(client, {
                id: snapshotEventId,
                seq: snapshotSeq,
                event: SSE_EVENT_TYPES.COMPLETED,
                orderId,
                data: {
                    orderId,
                    orderStatus: snapshot.orderStatus,
                    deliveryStatus: snapshot.delivery?.status ?? null,
                    completedAt: snapshot.updatedAt
                },
                emittedAt: snapshot.updatedAt
            });
            sseHub.closeClient(client, true);
        }
    } catch (error) {
        logger.error(
            { err: error, orderId, userId: actor.id },
            "Failed sending initial tracking SSE state"
        );
        sseHub.closeClient(client, true);
    }
}
