import { Request, Response } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { AUTH_ERROR_CODES } from "../auth/auth.constants.js";
import {
    IDEMPOTENCY_HEADER,
    IDEMPOTENCY_REPLAYED_HEADER,
    ORDER_ERROR_CODES
} from "./order.constants.js";
import { idempotencyKeySchema } from "./order.schema.js";
import { createOrder } from "./order.service.js";
import type { CreateOrderInput } from "./order.types.js";

function extractAndValidateIdempotencyKey(req: Request): string {
    const rawHeader = req.get(IDEMPOTENCY_HEADER);
    if (rawHeader === undefined) {
        throw new AppError(
            400,
            "Idempotency-Key header is required",
            ORDER_ERROR_CODES.IDEMPOTENCY_KEY_REQUIRED
        );
    }

    const parsed = idempotencyKeySchema.safeParse(rawHeader);
    if (!parsed.success) {
        throw new AppError(
            400,
            "Invalid Idempotency-Key header",
            ORDER_ERROR_CODES.INVALID_IDEMPOTENCY_KEY,
            parsed.error.flatten()
        );
    }

    return parsed.data;
}

export async function createOrderHandler(req: Request, res: Response): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const idempotencyKey = extractAndValidateIdempotencyKey(req);
    const result = await createOrder(
        req.user.id,
        idempotencyKey,
        req.body as CreateOrderInput
    );

    if (result.replayed) {
        res.setHeader(IDEMPOTENCY_REPLAYED_HEADER, "true");
    }

    res.status(result.statusCode).json(result.body);
}
