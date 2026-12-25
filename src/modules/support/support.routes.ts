import { Router } from "express";
import { Role } from "../../generated/prisma/enums.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { supportAskLimiter } from "../../middleware/rate-limiter.js";
import { idParamSchema } from "../../shared/schemas/common.schema.js";
import {
    validateBody,
    validateParams,
    validateQuery
} from "../../shared/utils/validate.js";
import {
    analyzeOrderDelayHandler,
    askSupportHandler,
    getOrderDelayAnalysisHandler,
    listDelayAnalysesHandler
} from "./support.controller.js";
import {
    askSupportSchema,
    listDelayAnalysesQuerySchema
} from "./support.schema.js";

export const supportRoutes = Router();

supportRoutes.post(
    "/ask",
    authenticate,
    authorize(Role.CUSTOMER),
    supportAskLimiter,
    validateBody(askSupportSchema),
    askSupportHandler
);

// Operations-facing delay intelligence routes (ADMIN only)
supportRoutes.get(
    "/delays",
    authenticate,
    authorize(Role.ADMIN),
    validateQuery(listDelayAnalysesQuerySchema),
    listDelayAnalysesHandler
);

supportRoutes.post(
    "/delays/orders/:id/analyze",
    authenticate,
    authorize(Role.ADMIN),
    validateParams(idParamSchema),
    analyzeOrderDelayHandler
);

supportRoutes.get(
    "/delays/orders/:id",
    authenticate,
    authorize(Role.ADMIN),
    validateParams(idParamSchema),
    getOrderDelayAnalysisHandler
);
