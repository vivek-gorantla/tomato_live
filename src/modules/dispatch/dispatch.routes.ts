import { Router } from "express";
import { Role } from "../../generated/prisma/enums.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validateParams, validateQuery } from "../../shared/utils/validate.js";
import { offerIdParamSchema, surgeQuerySchema } from "./dispatch.schema.js";
import {
    acceptDeliveryOfferHandler,
    getZoneSurgeHandler,
    rejectDeliveryOfferHandler
} from "./dispatch.controller.js";

export const dispatchRoutes = Router();

dispatchRoutes.get(
    "/surge",
    authenticate,
    validateQuery(surgeQuerySchema),
    getZoneSurgeHandler
);

dispatchRoutes.post(
    "/offers/:offerId/accept",
    authenticate,
    authorize(Role.RIDER),
    validateParams(offerIdParamSchema),
    acceptDeliveryOfferHandler
);

dispatchRoutes.post(
    "/offers/:offerId/reject",
    authenticate,
    authorize(Role.RIDER),
    validateParams(offerIdParamSchema),
    rejectDeliveryOfferHandler
);
