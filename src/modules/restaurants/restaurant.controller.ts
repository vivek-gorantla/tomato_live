import { Request, Response } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { AUTH_ERROR_CODES } from "../auth/auth.constants.js";
import type { IdParam } from "../../shared/schemas/common.schema.js";
import {
    createRestaurant,
    getRestaurantById,
    listActiveRestaurants,
    updateRestaurant
} from "./restaurant.service.js";
import type {
    CreateRestaurantInput,
    ListRestaurantsQuery,
    UpdateRestaurantInput
} from "./restaurant.types.js";

export async function listRestaurants(_req: Request, res: Response): Promise<void> {
    const query = res.locals.query as ListRestaurantsQuery;
    const result = await listActiveRestaurants(query);

    res.status(200).json({
        success: true,
        data: result.items,
        pagination: result.pagination
    });
}

export async function getRestaurant(_req: Request, res: Response): Promise<void> {
    const { id } = res.locals.params as IdParam;
    const restaurant = await getRestaurantById(id);

    res.status(200).json({
        success: true,
        data: { restaurant }
    });
}

export async function createRestaurantHandler(req: Request, res: Response): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const restaurant = await createRestaurant(req.body as CreateRestaurantInput, {
        id: req.user.id,
        role: req.user.role
    });

    res.status(201).json({
        success: true,
        data: { restaurant }
    });
}

export async function updateRestaurantHandler(req: Request, res: Response): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const { id } = res.locals.params as IdParam;
    const restaurant = await updateRestaurant(id, req.body as UpdateRestaurantInput, {
        id: req.user.id,
        role: req.user.role
    });

    res.status(200).json({
        success: true,
        data: { restaurant }
    });
}
