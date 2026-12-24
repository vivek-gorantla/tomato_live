import { Router } from "express";
import { Role } from "../../generated/prisma/enums.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validateParams } from "../../shared/utils/validate.js";
import { offerIdParamSchema } from "./dispatch.schema.js";
import {
    acceptDeliveryOfferHandler,
    rejectDeliveryOfferHandler
} from "./dispatch.controller.js";

export const dispatchRoutes = Router();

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
