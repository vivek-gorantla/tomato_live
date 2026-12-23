import { RequestHandler } from "express";
import { ZodType } from "zod";
import { AppError } from "../errors/app-error.js";

export function validateBody(schema: ZodType): RequestHandler {
    return (req, _res, next) => {
        const result = schema.safeParse(req.body);

        if (!result.success) {
            return next(
                new AppError(
                    400,
                    "Validation failed",
                    "VALIDATION_ERROR",
                    result.error.flatten()
                )
            );
        }

        req.body = result.data;
        next();
    };
}

export function validateParams(schema: ZodType): RequestHandler {
    return (req, res, next) => {
        const result = schema.safeParse(req.params);

        if (!result.success) {
            return next(
                new AppError(
                    400,
                    "Invalid route parameters",
                    "VALIDATION_ERROR",
                    result.error.flatten()
                )
            );
        }

        res.locals.params = result.data;
        next();
    };
}

export function validateQuery(schema: ZodType): RequestHandler {
    return (req, res, next) => {
        const result = schema.safeParse(req.query);

        if (!result.success) {
            return next(
                new AppError(
                    400,
                    "Invalid query parameters",
                    "VALIDATION_ERROR",
                    result.error.flatten()
                )
            );
        }

        // Express 5 exposes req.query as a read-only getter, so store parsed values on res.locals.
        res.locals.query = result.data;
        next();
    };
}
