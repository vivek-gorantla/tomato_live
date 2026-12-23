import { Request, Response } from "express";
import { OrderStatus } from "../../generated/prisma/enums.js";
import { AppError } from "../../shared/errors/app-error.js";
import type { IdParam } from "../../shared/schemas/common.schema.js";
import { AUTH_ERROR_CODES } from "../auth/auth.constants.js";
import {
    IDEMPOTENCY_HEADER,
    IDEMPOTENCY_REPLAYED_HEADER,
    ORDER_ERROR_CODES
} from "./order.constants.js";
import { idempotencyKeySchema } from "./order.schema.js";
import {
    assignRiderToOrder,
    createOrder,
    getOrderById,
    listOrders,
    transitionOrderStatus
} from "./order.service.js";
import type {
    AcceptOrderInput,
    AssignRiderInput,
    CreateOrderInput,
    ListOrdersQuery,
    ReasonActionInput,
    UpdateOrderStatusInput
} from "./order.types.js";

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

export async function listOrdersHandler(req: Request, res: Response): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const query = res.locals.query as ListOrdersQuery;
    const result = await listOrders({ id: req.user.id, role: req.user.role }, query);

    res.status(200).json({
        success: true,
        data: result.items,
        pagination: result.pagination
    });
}

export async function getOrderByIdHandler(req: Request, res: Response): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const { id } = res.locals.params as IdParam;
    const order = await getOrderById(id, { id: req.user.id, role: req.user.role });

    res.status(200).json({
        success: true,
        data: { order }
    });
}

export async function acceptOrderHandler(req: Request, res: Response): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const { id } = res.locals.params as IdParam;
    const { note } = req.body as AcceptOrderInput;

    const order = await transitionOrderStatus({
        orderId: id,
        targetStatus: OrderStatus.CONFIRMED,
        actor: { id: req.user.id, role: req.user.role },
        note: note ?? "Order accepted by restaurant"
    });

    res.status(200).json({ success: true, data: { order } });
}

export async function rejectOrderHandler(req: Request, res: Response): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const { id } = res.locals.params as IdParam;
    const { reason } = req.body as ReasonActionInput;

    const order = await transitionOrderStatus({
        orderId: id,
        targetStatus: OrderStatus.REJECTED,
        actor: { id: req.user.id, role: req.user.role },
        reason: reason ?? null,
        note: reason ?? "Order rejected by restaurant"
    });

    res.status(200).json({ success: true, data: { order } });
}

export async function updateOrderStatusHandler(req: Request, res: Response): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const { id } = res.locals.params as IdParam;
    const { status, note } = req.body as UpdateOrderStatusInput;

    const order = await transitionOrderStatus({
        orderId: id,
        targetStatus: status,
        actor: { id: req.user.id, role: req.user.role },
        note: note ?? null
    });

    res.status(200).json({ success: true, data: { order } });
}

export async function cancelOrderHandler(req: Request, res: Response): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const { id } = res.locals.params as IdParam;
    const { reason } = req.body as ReasonActionInput;

    const order = await transitionOrderStatus({
        orderId: id,
        targetStatus: OrderStatus.CANCELLED,
        actor: { id: req.user.id, role: req.user.role },
        reason: reason ?? null,
        note: reason ?? "Order cancelled"
    });

    res.status(200).json({ success: true, data: { order } });
}

export async function assignRiderHandler(req: Request, res: Response): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const { id } = res.locals.params as IdParam;
    const { riderId } = req.body as AssignRiderInput;

    const order = await assignRiderToOrder(id, riderId, {
        id: req.user.id,
        role: req.user.role
    });

    res.status(200).json({ success: true, data: { order } });
}
