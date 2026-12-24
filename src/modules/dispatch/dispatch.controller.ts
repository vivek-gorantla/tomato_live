import { Request, Response } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { AUTH_ERROR_CODES } from "../auth/auth.constants.js";
import {
    acceptDeliveryOffer,
    rejectDeliveryOffer
} from "./delivery-offer.service.js";
import type { OfferIdParam } from "./dispatch.schema.js";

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
