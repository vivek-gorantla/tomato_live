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
