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
import { menuRoutes } from "../menu/menu.routes.js";
import {
    createRestaurantSchema,
    listRestaurantsQuerySchema,
    updateRestaurantSchema
} from "./restaurant.schema.js";
import {
    createRestaurantHandler,
    getRestaurant,
    listRestaurants,
    updateRestaurantHandler
} from "./restaurant.controller.js";

export const restaurantRoutes = Router();

restaurantRoutes.get("/", validateQuery(listRestaurantsQuerySchema), listRestaurants);
restaurantRoutes.get("/:id", validateParams(idParamSchema), getRestaurant);

restaurantRoutes.post(
    "/",
    authenticate,
    authorize(Role.RESTAURANT, Role.ADMIN),
    validateBody(createRestaurantSchema),
    createRestaurantHandler
);

restaurantRoutes.patch(
    "/:id",
    authenticate,
    authorize(Role.RESTAURANT, Role.ADMIN),
    validateParams(idParamSchema),
    validateBody(updateRestaurantSchema),
    updateRestaurantHandler
);

restaurantRoutes.use("/:id/menu", menuRoutes);
