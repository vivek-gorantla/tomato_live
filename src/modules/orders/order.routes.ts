import { Router } from "express";
import { Role } from "../../generated/prisma/enums.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validateBody } from "../../shared/utils/validate.js";
import { createOrderSchema } from "./order.schema.js";
import { createOrderHandler } from "./order.controller.js";

export const orderRoutes = Router();

orderRoutes.post(
    "/",
    authenticate,
    authorize(Role.CUSTOMER),
    validateBody(createOrderSchema),
    createOrderHandler
);
