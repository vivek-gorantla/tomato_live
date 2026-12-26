import { Request, Response } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { AUTH_ERROR_CODES } from "../auth/auth.constants.js";
import {
    acceptDeliveryOffer,
    rejectDeliveryOffer
} from "./delivery-offer.service.js";
import { computeZoneSurge } from "./surge.service.js";
import type { OfferIdParam, SurgeQuery } from "./dispatch.schema.js";

export async function acceptDeliveryOfferHandler(
    req: Request,
    res: Response
): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const { offerId } = res.locals.params as OfferIdParam;
    const data = await acceptDeliveryOffer({
        offerId,
        actor: { id: req.user.id, role: req.user.role }
    });

    res.status(200).json({
        success: true,
        data
    });
}

export async function rejectDeliveryOfferHandler(
    req: Request,
    res: Response
): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const { offerId } = res.locals.params as OfferIdParam;
    const data = await rejectDeliveryOffer({
        offerId,
        actor: { id: req.user.id, role: req.user.role }
    });

    res.status(200).json({
        success: true,
        data
    });
}

export async function getZoneSurgeHandler(
    req: Request,
    res: Response
): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const { lat, lng, radiusKm } = res.locals.query as SurgeQuery;
    const surge = await computeZoneSurge({ latitude: lat, longitude: lng }, radiusKm);

    res.status(200).json({
        success: true,
        data: surge
    });
}
