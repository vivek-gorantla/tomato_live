import { Request, Response } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { AUTH_ERROR_CODES } from "../auth/auth.constants.js";
import {
    PAYMENT_ERROR_CODES,
    PAYMENT_IDEMPOTENCY_HEADER,
    PAYMENT_IDEMPOTENCY_REPLAYED_HEADER
} from "./payment.constants.js";
import { paymentIdempotencyKeySchema } from "./payment.validation.js";
import {
    getPaymentById,
    initiatePayment,
    simulateMockPayment
} from "./payment.service.js";
import type {
    InitiatePaymentInput,
    SimulateMockPaymentInput
} from "./payment.types.js";

function extractPaymentIdempotencyKey(req: Request): string {
    const rawHeader = req.get(PAYMENT_IDEMPOTENCY_HEADER);
    if (rawHeader === undefined) {
        throw new AppError(
            400,
            "Idempotency-Key header is required",
            PAYMENT_ERROR_CODES.IDEMPOTENCY_KEY_REQUIRED
        );
    }

    const parsed = paymentIdempotencyKeySchema.safeParse(rawHeader);
    if (!parsed.success) {
        throw new AppError(
            400,
            "Invalid Idempotency-Key header",
            PAYMENT_ERROR_CODES.INVALID_IDEMPOTENCY_KEY,
            parsed.error.flatten()
        );
    }

    return parsed.data;
}

export async function initiatePaymentHandler(
    req: Request,
    res: Response
): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const idempotencyKey = extractPaymentIdempotencyKey(req);
    const result = await initiatePayment(
        { id: req.user.id, role: req.user.role },
        idempotencyKey,
        req.body as InitiatePaymentInput
    );

    if (result.replayed) {
        res.setHeader(PAYMENT_IDEMPOTENCY_REPLAYED_HEADER, "true");
    }

    res.status(result.replayed ? 200 : 201).json({
        success: true,
        data: { payment: result.payment }
    });
}

export async function getPaymentByIdHandler(
    req: Request,
    res: Response
): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const { paymentId } = res.locals.params as { paymentId: string };
    const payment = await getPaymentById(paymentId, {
        id: req.user.id,
        role: req.user.role
    });

    res.status(200).json({
        success: true,
        data: { payment }
    });
}

export async function simulateMockPaymentHandler(
    req: Request,
    res: Response
): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const { paymentId } = res.locals.params as { paymentId: string };
    const result = await simulateMockPayment(
        paymentId,
        { id: req.user.id, role: req.user.role },
        req.body as SimulateMockPaymentInput
    );

    res.status(200).json({
        success: true,
        data: result
    });
}
