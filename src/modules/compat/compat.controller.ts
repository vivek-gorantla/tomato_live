import type { Request, Response } from "express";
import { RiderStatus, Role } from "../../generated/prisma/enums.js";
import { AppError } from "../../shared/errors/app-error.js";
import { AUTH_ERROR_CODES } from "../auth/auth.constants.js";
import { acceptDeliveryOffer } from "../dispatch/delivery-offer.service.js";
import {
    IDEMPOTENCY_HEADER,
    IDEMPOTENCY_REPLAYED_HEADER,
    ORDER_ERROR_CODES
} from "../orders/order.constants.js";
import { idempotencyKeySchema } from "../orders/order.schema.js";
import {
    createOrder,
    getOrderById,
    transitionOrderStatus
} from "../orders/order.service.js";
import { RIDER_ERROR_CODES } from "../riders/rider.constants.js";
import { askCustomerSupport } from "../support/support.service.js";
import { ingestRiderLocation } from "../tracking/location-ingestion.service.js";
import { streamOrderTrackingHandler } from "../tracking/tracking.controller.js";
import type { EvalActorsInput } from "./compat.schema.js";
import {
    formatCompatOrder,
    listPendingOffersForRider,
    provisionEvalActors,
    resolveAuthorizedRiderProfile
} from "./compat.service.js";

function requireUser(req: Request): { id: string; role: Role } {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }
    return { id: req.user.id, role: req.user.role };
}

function extractIdempotencyKey(req: Request): string {
    const raw = req.get(IDEMPOTENCY_HEADER);
    if (raw === undefined) {
        throw new AppError(
            400,
            "Idempotency-Key header is required",
            ORDER_ERROR_CODES.IDEMPOTENCY_KEY_REQUIRED
        );
    }
    const parsed = idempotencyKeySchema.safeParse(raw);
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

export async function evalActorsHandler(req: Request, res: Response): Promise<void> {
    const result = await provisionEvalActors(req.body as EvalActorsInput);
    res.status(201).json(result);
}

export async function compatCreateOrderHandler(
    req: Request,
    res: Response
): Promise<void> {
    const user = requireUser(req);
    const idempotencyKey = extractIdempotencyKey(req);
    const body = req.body as {
        restaurantId?: string;
        restaurant_id?: string;
        items: Array<{ menuItemId?: string; menu_item_id?: string; quantity: number }>;
        deliveryAddress?: string;
        delivery_address?: string;
        deliveryLatitude?: number | null;
        delivery_latitude?: number | null;
        delivery_lat?: number | null;
        deliveryLongitude?: number | null;
        delivery_longitude?: number | null;
        delivery_lng?: number | null;
        dropoff?: { lat: number; lng: number };
        notes?: string | null;
    };

    const result = await createOrder(user.id, idempotencyKey, {
        restaurantId: (body.restaurantId ?? body.restaurant_id)!,
        deliveryAddress: (body.deliveryAddress ?? body.delivery_address)!,
        deliveryLatitude:
            body.deliveryLatitude ??
            body.delivery_latitude ??
            body.delivery_lat ??
            body.dropoff?.lat ??
            null,
        deliveryLongitude:
            body.deliveryLongitude ??
            body.delivery_longitude ??
            body.delivery_lng ??
            body.dropoff?.lng ??
            null,
        notes: body.notes ?? null,
        items: body.items.map((item) => ({
            menuItemId: (item.menuItemId ?? item.menu_item_id)!,
            quantity: item.quantity
        }))
    });

    if (result.replayed) {
        res.setHeader(IDEMPOTENCY_REPLAYED_HEADER, "true");
    }

    res.status(result.statusCode).json(formatCompatOrder(result.body.data.order));
}

export async function compatGetOrderHandler(req: Request, res: Response): Promise<void> {
    const user = requireUser(req);
    const { id } = res.locals.params as { id: string };
    const order = await getOrderById(id, user);
    res.status(200).json(formatCompatOrder(order));
}

export async function compatUpdateOrderStatusHandler(
    req: Request,
    res: Response
): Promise<void> {
    const user = requireUser(req);
    const { id } = res.locals.params as { id: string };
    const { status, note, reason } = req.body as {
        status: Parameters<typeof transitionOrderStatus>[0]["targetStatus"];
        note?: string | null;
        reason?: string | null;
    };

    const order = await transitionOrderStatus({
        orderId: id,
        targetStatus: status,
        actor: user,
        note: note ?? null,
        reason: reason ?? null,
        requirePaymentForConfirm: true
    });

    res.status(200).json(formatCompatOrder(order));
}

export async function compatUpdateRiderLocationHandler(
    req: Request,
    res: Response
): Promise<void> {
    const user = requireUser(req);
    const { id } = res.locals.params as { id: string };
    const profile = await resolveAuthorizedRiderProfile(id, user);

    if (profile.status === RiderStatus.OFFLINE) {
        throw new AppError(
            409,
            "Rider must be online to update location",
            RIDER_ERROR_CODES.RIDER_NOT_ONLINE
        );
    }

    const body = req.body as {
        latitude?: number;
        lat?: number;
        longitude?: number;
        lng?: number;
        heading?: number | null;
        speedMps?: number | null;
        speed_mps?: number | null;
        accuracyM?: number | null;
        accuracy_m?: number | null;
        recordedAt?: string;
        recorded_at?: string;
    };

    const result = await ingestRiderLocation(profile.id, {
        latitude: (body.latitude ?? body.lat)!,
        longitude: (body.longitude ?? body.lng)!,
        heading: body.heading ?? null,
        speedMps: body.speedMps ?? body.speed_mps ?? null,
        accuracyM: body.accuracyM ?? body.accuracy_m ?? null,
        recordedAt: body.recordedAt ?? body.recorded_at
    });

    res.status(200).json({
        id: profile.userId,
        rider_id: profile.userId,
        profile_id: profile.id,
        latitude: result.latitude,
        longitude: result.longitude,
        updated_at: result.updatedAt,
        ignored: result.ignored ?? false,
        active_order_count: result.activeOrderCount ?? 0
    });
}

export async function compatListRiderOffersHandler(
    req: Request,
    res: Response
): Promise<void> {
    const user = requireUser(req);
    const { id } = res.locals.params as { id: string };
    const offers = await listPendingOffersForRider(id, user);
    res.status(200).json({ offers });
}

export async function compatAcceptRiderOfferHandler(
    req: Request,
    res: Response
): Promise<void> {
    const user = requireUser(req);
    const { id, offerId } = res.locals.params as { id: string; offerId: string };
    const profile = await resolveAuthorizedRiderProfile(id, user);

    const result = await acceptDeliveryOffer({
        offerId,
        actor: { id: profile.userId, role: user.role }
    });

    res.status(200).json({
        offer_id: result.offer.id,
        order_id: result.offer.orderId,
        rider_id: result.offer.riderId,
        status: result.offer.status,
        responded_at: result.offer.respondedAt.toISOString(),
        order: result.order
    });
}

export async function compatTrackOrderHandler(
    req: Request,
    res: Response
): Promise<void> {
    const { id } = res.locals.params as { id: string };
    res.locals.params = { orderId: id };
    await streamOrderTrackingHandler(req, res);
}

export async function compatAskSupportHandler(
    req: Request,
    res: Response
): Promise<void> {
    const user = requireUser(req);
    const body = req.body as {
        question: string;
        orderId?: string;
        order_id?: string;
    };

    const data = await askCustomerSupport(
        user,
        {
            question: body.question,
            orderId: body.orderId ?? body.order_id
        },
        {
            requestId: typeof req.id === "string" ? req.id : undefined
        }
    );

    res.status(200).json({
        success: true,
        ...data
    });
}
