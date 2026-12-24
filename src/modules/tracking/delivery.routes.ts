import { Router } from "express";
import { Role } from "../../generated/prisma/enums.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validateBody, validateParams } from "../../shared/utils/validate.js";
import {
    arriveAtRestaurantHandler,
    deliverOrderHandler,
    getDeliveryByOrderIdHandler,
    listActiveDeliveriesHandler,
    pickupOrderHandler
} from "./tracking.controller.js";
import { deliveryActionSchema, orderIdParamSchema } from "./tracking.schema.js";

export const deliveryRoutes = Router();

deliveryRoutes.get(
    "/active",
    authenticate,
    authorize(Role.RIDER),
    listActiveDeliveriesHandler
);

deliveryRoutes.get(
    "/:orderId",
    authenticate,
    validateParams(orderIdParamSchema),
    getDeliveryByOrderIdHandler
);

deliveryRoutes.post(
    "/:orderId/arrive-restaurant",
    authenticate,
    authorize(Role.RIDER, Role.ADMIN),
    validateParams(orderIdParamSchema),
    validateBody(deliveryActionSchema),
    arriveAtRestaurantHandler
);

deliveryRoutes.post(
    "/:orderId/pickup",
    authenticate,
    authorize(Role.RIDER, Role.ADMIN),
    validateParams(orderIdParamSchema),
    validateBody(deliveryActionSchema),
    pickupOrderHandler
);

deliveryRoutes.post(
    "/:orderId/deliver",
    authenticate,
    authorize(Role.RIDER, Role.ADMIN),
    validateParams(orderIdParamSchema),
    validateBody(deliveryActionSchema),
    deliverOrderHandler
);
