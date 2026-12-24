import { logger } from "../../../config/logger.js";
import type { DeliveryOfferResult } from "../dispatch.types.js";

export interface RiderNotificationService {
    notifyOfferCreated(riderUserId: string, offer: DeliveryOfferResult): Promise<void>;
    notifyOfferExpired(
        riderUserId: string,
        offerId: string,
        orderId: string
    ): Promise<void>;
}

/**
 * Default logger-backed adapter.
 * Swap with a Socket.IO / push notification adapter via `setRiderNotificationService`.
 */
export const loggerRiderNotificationService: RiderNotificationService = {
    async notifyOfferCreated(riderUserId, offer) {
        logger.info(
            {
                riderUserId,
                offerId: offer.id,
                orderId: offer.orderId,
                expiresAt: offer.expiresAt
            },
            "Notification: delivery offer created for rider"
        );
    },
    async notifyOfferExpired(riderUserId, offerId, orderId) {
        logger.info(
            {
                riderUserId,
                offerId,
                orderId
            },
            "Notification: delivery offer expired for rider"
        );
    }
};

let activeNotificationService: RiderNotificationService = loggerRiderNotificationService;

export function getRiderNotificationService(): RiderNotificationService {
    return activeNotificationService;
}

export function setRiderNotificationService(service: RiderNotificationService): void {
    activeNotificationService = service;
}

export async function notifyOfferCreatedSafely(
    riderUserId: string,
    offer: DeliveryOfferResult
): Promise<void> {
    try {
        await activeNotificationService.notifyOfferCreated(riderUserId, offer);
    } catch (error) {
        logger.warn(
            { err: error, riderUserId, offerId: offer.id, orderId: offer.orderId },
            "Best-effort offer-created notification failed"
        );
    }
}

export async function notifyOfferExpiredSafely(
    riderUserId: string,
    offerId: string,
    orderId: string
): Promise<void> {
    try {
        await activeNotificationService.notifyOfferExpired(riderUserId, offerId, orderId);
    } catch (error) {
        logger.warn(
            { err: error, riderUserId, offerId, orderId },
            "Best-effort offer-expired notification failed"
        );
    }
}
