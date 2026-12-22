import { RequestHandler } from "express";
import type { Role } from "../generated/prisma/enums.js";
import { logger } from "../config/logger.js";
import { AppError } from "../shared/errors/app-error.js";
import { AUTH_ERROR_CODES } from "../modules/auth/auth.constants.js";

/**
 * Verifies whether the authenticated user is allowed to perform an operation.
 * Must be placed after `authenticate`.
 */
export function authorize(...allowedRoles: Role[]): RequestHandler {
    return (req, _res, next) => {
        if (!req.user) {
            return next(
                new AppError(
                    401,
                    "Authentication required",
                    AUTH_ERROR_CODES.UNAUTHENTICATED
                )
            );
        }

        if (!allowedRoles.includes(req.user.role)) {
            logger.warn(
                {
                    userId: req.user.id,
                    role: req.user.role,
                    allowedRoles,
                    path: req.originalUrl,
                    requestId: req.id
                },
                "Security event: unauthorized role access attempt"
            );
            return next(
                new AppError(
                    403,
                    "You do not have permission to perform this action",
                    AUTH_ERROR_CODES.FORBIDDEN
                )
            );
        }

        next();
    };
}
