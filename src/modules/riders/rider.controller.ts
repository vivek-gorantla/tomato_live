import { Request, Response } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { AUTH_ERROR_CODES } from "../auth/auth.constants.js";
import {
    createRiderProfile,
    getRiderCapacity,
    recordRiderHeartbeat,
    updateRiderAvailability,
    updateRiderLocation
} from "./rider.service.js";
import type {
    ChangeRiderStatusInput,
    CreateRiderProfileInput,
    UpdateRiderLocationInput
} from "./rider.types.js";

export async function createRiderProfileHandler(req: Request, res: Response): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const riderProfile = await createRiderProfile(
        { id: req.user.id, role: req.user.role },
        req.body as CreateRiderProfileInput
    );

    res.status(201).json({
        success: true,
        data: { riderProfile }
    });
}

export async function updateRiderAvailabilityHandler(
    req: Request,
    res: Response
): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const result = await updateRiderAvailability(
        { id: req.user.id, role: req.user.role },
        req.body as ChangeRiderStatusInput
    );

    res.status(200).json({
        success: true,
        data: result
    });
}

export async function recordRiderHeartbeatHandler(
    req: Request,
    res: Response
): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const data = await recordRiderHeartbeat({
        id: req.user.id,
        role: req.user.role
    });

    res.status(200).json({
        success: true,
        message: "Heartbeat received",
        data
    });
}

export async function getRiderCapacityHandler(
    req: Request,
    res: Response
): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const result = await getRiderCapacity({
        id: req.user.id,
        role: req.user.role
    });

    res.status(200).json({
        success: true,
        message: "Rider capacity retrieved successfully",
        data: result
    });
}

export async function updateRiderLocationHandler(
    req: Request,
    res: Response
): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const data = await updateRiderLocation(
        { id: req.user.id, role: req.user.role },
        req.body as UpdateRiderLocationInput
    );

    res.status(200).json({
        success: true,
        data
    });
}