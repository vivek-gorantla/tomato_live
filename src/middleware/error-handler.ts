import { Request, Response, NextFunction } from "express";
import { AppError } from "../shared/errors/app-error.js";
import { logger } from "../config/logger.js";

export function errorHandler(
    err: Error,
    req: Request,
    res: Response,
    _next: NextFunction
) {
    const isOperational = err instanceof AppError;

    const statusCode = isOperational
        ? err.statusCode
        : 500;

    const message = isOperational
        ? err.message
        : "Internal server error";

    logger.error({
        err,
        requestId: req.id,
        method: req.method,
        path: req.originalUrl
    }, "Request failed");

    res.status(statusCode).json({
        success: false,
        message,
        code: isOperational ? err.code : "INTERNAL_ERROR",
        requestId: req.id,
        ...(isOperational && err.details !== undefined ? { details: err.details } : {})
    });
}
