import express, { Router } from "express";
import { Role } from "../../generated/prisma/enums.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import {
    riderLocationLimiter,
    supportAskLimiter
} from "../../middleware/rate-limiter.js";
import {
    validateBody,
    validateParams,
    validateQuery
} from "../../shared/utils/validate.js";
import { evalPaymentWebhookHandler } from "../payments/webhooks/eval-webhook.controller.js";
import { trackingStreamQuerySchema } from "../tracking/tracking.schema.js";
import {
    compatAcceptRiderOfferHandler,
    compatAskSupportHandler,
    compatCreateOrderHandler,
    compatGetOrderHandler,
    compatListRiderOffersHandler,
    compatTrackOrderHandler,
    compatUpdateOrderStatusHandler,
    compatUpdateRiderLocationHandler,
    evalActorsHandler
} from "./compat.controller.js";
import {
    compatCreateOrderSchema,
    compatOrderIdParamSchema,
    compatRiderIdParamSchema,
    compatRiderLocationSchema,
    compatRiderOfferParamsSchema,
    compatSupportAskSchema,
    compatUpdateOrderStatusSchema,
    evalActorsSchema
} from "./compat.schema.js";

/**
 * Raw-body webhook router mounted BEFORE express.json().
 */
export const compatPaymentWebhookRoutes = Router();

compatPaymentWebhookRoutes.post(
    "/webhook",
    express.raw({ type: "*/*", limit: "256kb" }),
    evalPaymentWebhookHandler
);

/**
 * Evaluation hook router (mounted only when ENABLE_EVAL_HOOKS=true).
 */
export const evalRoutes = Router();

evalRoutes.post(
    "/actors",
    validateBody(evalActorsSchema),
    evalActorsHandler
);

/**
 * Primary contract routes mounted at /api/* alongside /api/v1/*.
 */
export const compatOrderRoutes = Router();

compatOrderRoutes.post(
    "/",
    authenticate,
    authorize(Role.CUSTOMER),
    validateBody(compatCreateOrderSchema),
    compatCreateOrderHandler
);

compatOrderRoutes.get(
    "/:id",
    authenticate,
    validateParams(compatOrderIdParamSchema),
    compatGetOrderHandler
);

compatOrderRoutes.post(
    "/:id/status",
    authenticate,
    validateParams(compatOrderIdParamSchema),
    validateBody(compatUpdateOrderStatusSchema),
    compatUpdateOrderStatusHandler
);

// Accepts either Authorization: Bearer <token> OR ?ticket=<opaque>.
compatOrderRoutes.get(
    "/:id/track",
    validateParams(compatOrderIdParamSchema),
    validateQuery(trackingStreamQuerySchema),
    compatTrackOrderHandler
);

export const compatRiderRoutes = Router();

compatRiderRoutes.post(
    "/:id/location",
    authenticate,
    authorize(Role.RIDER, Role.ADMIN),
    riderLocationLimiter,
    validateParams(compatRiderIdParamSchema),
    validateBody(compatRiderLocationSchema),
    compatUpdateRiderLocationHandler
);

compatRiderRoutes.get(
    "/:id/offers",
    authenticate,
    authorize(Role.RIDER, Role.ADMIN),
    validateParams(compatRiderIdParamSchema),
    compatListRiderOffersHandler
);

compatRiderRoutes.post(
    "/:id/offers/:offerId/accept",
    authenticate,
    authorize(Role.RIDER),
    validateParams(compatRiderOfferParamsSchema),
    compatAcceptRiderOfferHandler
);

export const compatSupportRoutes = Router();

compatSupportRoutes.post(
    "/ask",
    authenticate,
    authorize(Role.CUSTOMER),
    supportAskLimiter,
    validateBody(compatSupportAskSchema),
    compatAskSupportHandler
);
