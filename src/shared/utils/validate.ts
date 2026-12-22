
import { RequestHandler } from "express";
import { ZodSchema } from "zod";
import { AppError } from "../errors/app-error.js";

export function validateBody(
    schema: ZodSchema
): RequestHandler {
    return (req, _res, next) => {
        const result = schema.safeParse(req.body);

        if (!result.success) {
            return next(
                new AppError(
                    400,
                    JSON.stringify(result.error.flatten())
                )
            );
        }

        req.body = result.data;
        next();
    };
}
