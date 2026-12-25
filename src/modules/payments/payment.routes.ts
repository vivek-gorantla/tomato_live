import express, { Router } from "express";
import { Role } from "../../generated/prisma/enums.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validateBody, validateParams } from "../../shared/utils/validate.js";
import {
    getPaymentByIdHandler,
    initiatePaymentHandler,
    simulateMockPaymentHandler
} from "./payment.controller.js";
import {
    initiatePaymentSchema,
    paymentIdParamSchema,
    simulateMockPaymentSchema
} from "./payment.validation.js";
import { mockPaymentWebhookHandler } from "./webhooks/webhook.controller.js";

/**
 * Webhook routes MUST be mounted before `express.json()` so the handler
 * receives the exact raw HTTP request bytes for HMAC-SHA256 verification.
 */
export const paymentWebhookRoutes = Router();

paymentWebhookRoutes.post(
    "/mock",
    express.raw({ type: "*/*", limit: "256kb" }),
    mockPaymentWebhookHandler
);

export const paymentRoutes = Router();

paymentRoutes.post(
    "/initiate",
    authenticate,
    authorize(Role.CUSTOMER),
    validateBody(initiatePaymentSchema),
    initiatePaymentHandler
);

paymentRoutes.get(
    "/:paymentId",
    authenticate,
    authorize(Role.CUSTOMER, Role.ADMIN),
    validateParams(paymentIdParamSchema),
    getPaymentByIdHandler
);

/**
 * Development/testing-only simulation router.
 * Only mounted when NODE_ENV !== "production" && ENABLE_MOCK_PAYMENTS === true.
 */
export const mockPaymentRoutes = Router();

mockPaymentRoutes.post(
    "/:paymentId/simulate",
    authenticate,
    authorize(Role.CUSTOMER, Role.ADMIN),
    validateParams(paymentIdParamSchema),
    validateBody(simulateMockPaymentSchema),
    simulateMockPaymentHandler
);
