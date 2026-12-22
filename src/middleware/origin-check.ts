import { RequestHandler } from "express";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { AppError } from "../shared/errors/app-error.js";

/**
 * CSRF defense-in-depth for cookie-authenticated endpoints.
 * Rejects browser requests whose Origin or Referer origin is not in CORS_ORIGINS.
 */
export const verifyOrigin: RequestHandler = (req, _res, next) => {
    const originHeader = req.get("origin");
    const refererHeader = req.get("referer");

    if (originHeader) {
        if (!env.CORS_ORIGINS.includes(originHeader)) {
            logger.warn(
                { origin: originHeader, path: req.originalUrl, requestId: req.id },
                "Security event: rejected cookie request with untrusted Origin"
            );
            return next(new AppError(403, "Invalid request origin", "INVALID_ORIGIN"));
        }
        return next();
    }

    if (refererHeader) {
        try {
            const refererOrigin = new URL(refererHeader).origin;
            if (!env.CORS_ORIGINS.includes(refererOrigin)) {
                logger.warn(
                    { refererOrigin, path: req.originalUrl, requestId: req.id },
                    "Security event: rejected cookie request with untrusted Referer"
                );
                return next(new AppError(403, "Invalid request origin", "INVALID_ORIGIN"));
            }
            return next();
        } catch {
            return next(new AppError(403, "Invalid request origin", "INVALID_ORIGIN"));
        }
    }

    // No Origin or Referer header (non-browser clients / curl / Supertest).
    if (env.NODE_ENV === "production" && req.headers.cookie) {
        logger.warn(
            { path: req.originalUrl, requestId: req.id },
            "Security event: cookie-authenticated request missing Origin and Referer headers"
        );
    }

    next();
};
