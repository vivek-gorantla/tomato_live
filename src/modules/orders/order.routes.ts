import { Router } from "express";
import { Role } from "../../generated/prisma/enums.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { idParamSchema } from "../../shared/schemas/common.schema.js";
import {
    validateBody,
    validateParams,
    validateQuery
} from "../../shared/utils/validate.js";
import {
    acceptOrderSchema,
    assignRiderSchema,
    createOrderSchema,
    listOrdersQuerySchema,
    reasonActionSchema,
    updateOrderStatusSchema
} from "./order.schema.js";
import {
    acceptOrderHandler,
    assignRiderHandler,
    cancelOrderHandler,
    createOrderHandler,
    getOrderByIdHandler,
    listOrdersHandler,
    rejectOrderHandler,
    updateOrderStatusHandler
} from "./order.controller.js";

export const orderRoutes = Router();

orderRoutes.get(
    "/",
    authenticate,
    validateQuery(listOrdersQuerySchema),
    listOrdersHandler
);

orderRoutes.get(
    "/:id",
    authenticate,
    validateParams(idParamSchema),
    getOrderByIdHandler
);

orderRoutes.post(
    "/",
    authenticate,
    authorize(Role.CUSTOMER),
    validateBody(createOrderSchema),
    createOrderHandler
);

orderRoutes.patch(
    "/:id/accept",
    authenticate,
    authorize(Role.RESTAURANT, Role.ADMIN),
    validateParams(idParamSchema),
    validateBody(acceptOrderSchema),
    acceptOrderHandler
);

orderRoutes.patch(
    "/:id/reject",
    authenticate,
    authorize(Role.RESTAURANT, Role.ADMIN),
    validateParams(idParamSchema),
    validateBody(reasonActionSchema),
    rejectOrderHandler
);

orderRoutes.patch(
    "/:id/status",
    authenticate,
    validateParams(idParamSchema),
    validateBody(updateOrderStatusSchema),
    updateOrderStatusHandler
);

orderRoutes.post(
    "/:id/cancel",
    authenticate,
    authorize(Role.CUSTOMER, Role.RESTAURANT, Role.ADMIN),
    validateParams(idParamSchema),
    validateBody(reasonActionSchema),
    cancelOrderHandler
);

orderRoutes.patch(
    "/:id/assign-rider",
    authenticate,
    authorize(Role.ADMIN),
    validateParams(idParamSchema),
    validateBody(assignRiderSchema),
    assignRiderHandler
);
