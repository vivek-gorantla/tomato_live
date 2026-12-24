import { randomBytes } from "node:crypto";
import { redis } from "../../../config/redis.js";
import { logger } from "../../../config/logger.js";
import { AppError } from "../../../shared/errors/app-error.js";
import {
    TRACKING_CONFIG,
    TRACKING_ERROR_CODES,
    TRACKING_REDIS_KEYS
} from "../tracking.constants.js";
import type { SseTicketPayload, TrackingActor } from "../tracking.types.js";

export async function issueSseTicket(
    actor: TrackingActor,
    orderId: string
): Promise<{ ticket: string; expiresIn: number }> {
    const ticket = randomBytes(24).toString("base64url");
    const payload: SseTicketPayload = {
        userId: actor.id,
        role: actor.role,
        orderId,
        createdAt: new Date().toISOString()
    };

    await redis.set(
        TRACKING_REDIS_KEYS.sseTicket(ticket),
        JSON.stringify(payload),
        "EX",
        TRACKING_CONFIG.SSE_TICKET_TTL_SECONDS
    );

    logger.debug(
        { userId: actor.id, role: actor.role, orderId },
        "Issued short-lived single-use SSE stream ticket"
    );

    return {
        ticket,
        expiresIn: TRACKING_CONFIG.SSE_TICKET_TTL_SECONDS
    };
}

export async function consumeSseTicket(
    ticket: string,
    expectedOrderId: string
): Promise<TrackingActor> {
    const key = TRACKING_REDIS_KEYS.sseTicket(ticket);
    const raw = await redis.getdel(key);

    if (!raw) {
        throw new AppError(
            401,
            "Invalid or expired SSE stream ticket",
            TRACKING_ERROR_CODES.INVALID_SSE_TICKET
        );
    }

    let payload: SseTicketPayload;
    try {
        payload = JSON.parse(raw) as SseTicketPayload;
    } catch {
        throw new AppError(
            401,
            "Invalid SSE stream ticket payload",
            TRACKING_ERROR_CODES.INVALID_SSE_TICKET
        );
    }

    if (payload.orderId !== expectedOrderId) {
        logger.warn(
            {
                userId: payload.userId,
                ticketOrderId: payload.orderId,
                requestedOrderId: expectedOrderId
            },
            "Security event: SSE stream ticket used for mismatched order"
        );
        throw new AppError(
            401,
            "SSE stream ticket does not match requested order",
            TRACKING_ERROR_CODES.INVALID_SSE_TICKET
        );
    }

    return {
        id: payload.userId,
        role: payload.role
    };
}
