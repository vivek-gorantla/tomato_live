import { Request, Response } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { AUTH_ERROR_CODES } from "../auth/auth.constants.js";
import type { IdParam } from "../../shared/schemas/common.schema.js";
import {
    createMenuCategory,
    createMenuItem,
    getRestaurantMenu,
    updateMenuCategory,
    updateMenuItem
} from "./menu.service.js";
import type {
    CreateCategoryInput,
    CreateMenuItemInput,
    UpdateCategoryInput,
    UpdateMenuItemInput
} from "./menu.types.js";

export async function getMenuHandler(_req: Request, res: Response): Promise<void> {
    const { id } = res.locals.params as IdParam;
    const menu = await getRestaurantMenu(id);

    res.status(200).json({
        success: true,
        data: menu
    });
}

export async function createCategoryHandler(req: Request, res: Response): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const { id } = res.locals.params as IdParam;
    const category = await createMenuCategory(id, req.body as CreateCategoryInput, {
        id: req.user.id,
        role: req.user.role
    });

    res.status(201).json({
        success: true,
        data: { category }
    });
}

export async function updateCategoryHandler(req: Request, res: Response): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const { id, categoryId } = res.locals.params as { id: string; categoryId: string };
    const category = await updateMenuCategory(
        id,
        categoryId,
        req.body as UpdateCategoryInput,
        {
            id: req.user.id,
            role: req.user.role
        }
    );

    res.status(200).json({
        success: true,
        data: { category }
    });
}

export async function createItemHandler(req: Request, res: Response): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const { id } = res.locals.params as IdParam;
    const item = await createMenuItem(id, req.body as CreateMenuItemInput, {
        id: req.user.id,
        role: req.user.role
    });

    res.status(201).json({
        success: true,
        data: { item }
    });
}

export async function updateItemHandler(req: Request, res: Response): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const { id, itemId } = res.locals.params as { id: string; itemId: string };
    const item = await updateMenuItem(id, itemId, req.body as UpdateMenuItemInput, {
        id: req.user.id,
        role: req.user.role
    });

    res.status(200).json({
        success: true,
        data: { item }
    });
}
