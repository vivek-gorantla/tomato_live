import { Router } from "express";
import { Role } from "../../generated/prisma/enums.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { idParamSchema } from "../../shared/schemas/common.schema.js";
import { validateBody, validateParams } from "../../shared/utils/validate.js";
import {
    createCategorySchema,
    createMenuItemSchema,
    restaurantCategoryParamsSchema,
    restaurantItemParamsSchema,
    updateCategorySchema,
    updateMenuItemSchema
} from "./menu.schema.js";
import {
    createCategoryHandler,
    createItemHandler,
    getMenuHandler,
    updateCategoryHandler,
    updateItemHandler
} from "./menu.controller.js";

export const menuRoutes = Router({ mergeParams: true });

menuRoutes.get("/", validateParams(idParamSchema), getMenuHandler);

menuRoutes.post(
    "/categories",
    authenticate,
    authorize(Role.RESTAURANT, Role.ADMIN),
    validateParams(idParamSchema),
    validateBody(createCategorySchema),
    createCategoryHandler
);

menuRoutes.patch(
    "/categories/:categoryId",
    authenticate,
    authorize(Role.RESTAURANT, Role.ADMIN),
    validateParams(restaurantCategoryParamsSchema),
    validateBody(updateCategorySchema),
    updateCategoryHandler
);

menuRoutes.post(
    "/items",
    authenticate,
    authorize(Role.RESTAURANT, Role.ADMIN),
    validateParams(idParamSchema),
    validateBody(createMenuItemSchema),
    createItemHandler
);

menuRoutes.patch(
    "/items/:itemId",
    authenticate,
    authorize(Role.RESTAURANT, Role.ADMIN),
    validateParams(restaurantItemParamsSchema),
    validateBody(updateMenuItemSchema),
    updateItemHandler
);
