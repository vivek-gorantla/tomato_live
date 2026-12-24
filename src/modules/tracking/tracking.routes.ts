import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { sseTicketLimiter } from "../../middleware/rate-limiter.js";
import { validateParams, validateQuery } from "../../shared/utils/validate.js";
import {
    createSseTicketHandler,
    getLocationHistoryHandler,
    getTrackingSnapshotHandler,
    streamOrderTrackingHandler
} from "./tracking.controller.js";
import {
    locationHistoryQuerySchema,
    orderIdParamSchema,
    trackingStreamQuerySchema
} from "./tracking.schema.js";

export const trackingRoutes = Router();

trackingRoutes.get(
    "/orders/:orderId",
    authenticate,
    validateParams(orderIdParamSchema),
    getTrackingSnapshotHandler
);

trackingRoutes.get(
    "/orders/:orderId/history",
    authenticate,
    validateParams(orderIdParamSchema),
    validateQuery(locationHistoryQuerySchema),
    getLocationHistoryHandler
);

trackingRoutes.post(
    "/orders/:orderId/stream-ticket",
    authenticate,
    sseTicketLimiter,
    validateParams(orderIdParamSchema),
    createSseTicketHandler
);

// Accepts either Authorization: Bearer <token> OR single-use ?ticket=<opaque>.
trackingRoutes.get(
    "/orders/:orderId/stream",
    validateParams(orderIdParamSchema),
    validateQuery(trackingStreamQuerySchema),
    streamOrderTrackingHandler
);
