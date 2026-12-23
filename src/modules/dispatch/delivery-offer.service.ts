import { Prisma } from "../../generated/prisma/client.js";
import {
    DeliveryOfferStatus,
    OrderStatus
} from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { logger } from "../../config/logger.js";
import { AppError } from "../../shared/errors/app-error.js";
import { ORDER_ERROR_CODES } from "../orders/order.constants.js";
import {
    RIDER_ACTIVE_ORDER_STATUSES,
    RIDER_ERROR_CODES
} from "../riders/rider.constants.js";
import { isRiderEligibleForDelivery } from "../riders/rider.service.js";
import { DISPATCH_CONFIG, DISPATCH_ERROR_CODES } from "./dispatch.constants.js";
import type {
    CreateDeliveryOfferInput,
    DeliveryOfferResult
} from "./dispatch.types.js";

const DISPATCHABLE_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
    OrderStatus.CONFIRMED,
    OrderStatus.PREPARING,
    OrderStatus.READY_FOR_PICKUP
]);

function isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function assertRiderEligible(
    eligibility: Awaited<ReturnType<typeof isRiderEligibleForDelivery>>
): void {
    if (eligibility.eligible) {
        return;
    }

    switch (eligibility.reason) {
        case "RIDER_PROFILE_NOT_FOUND":
            throw new AppError(
                404,
                "Rider profile not found",
                RIDER_ERROR_CODES.RIDER_PROFILE_NOT_FOUND
            );
        case "RIDER_CAPACITY_FULL":
            throw new AppError(
                409,
                "Rider has reached maximum concurrent active deliveries",
                DISPATCH_ERROR_CODES.RIDER_CAPACITY_EXCEEDED
            );
        case "RIDER_OFFLINE":
        case "RIDER_INACTIVE":
            throw new AppError(
                409,
                "Rider must be online and active to receive delivery offers",
                RIDER_ERROR_CODES.RIDER_NOT_ONLINE
            );
        default:
            throw new AppError(
                409,
                "Rider is not eligible for delivery",
                DISPATCH_ERROR_CODES.NO_ELIGIBLE_RIDERS
            );
    }
}

export async function createDeliveryOffer(
    input: CreateDeliveryOfferInput
): Promise<DeliveryOfferResult> {
    const { orderId, riderId } = input;

    // Fast-fail eligibility check (profile exists, online, active Redis heartbeat, capacity).
    const eligibility = await isRiderEligibleForDelivery(riderId);
    assertRiderEligible(eligibility);

    const now = new Date();
    const expiresAt = new Date(
        now.getTime() + DISPATCH_CONFIG.OFFER_EXPIRY_SECONDS * 1000
    );

    try {
        const offer = await prisma.$transaction(async (tx) => {
            const order = await tx.order.findUnique({
                where: { id: orderId },
                select: {
                    id: true,
                    status: true,
                    riderId: true
                }
            });

            if (!order) {
                throw new AppError(
                    404,
                    "Order not found",
                    ORDER_ERROR_CODES.ORDER_NOT_FOUND
                );
            }

            if (order.riderId !== null) {
                throw new AppError(
                    409,
                    "Order already has an assigned rider",
                    DISPATCH_ERROR_CODES.ORDER_ALREADY_ASSIGNED
                );
            }

            if (!DISPATCHABLE_ORDER_STATUSES.has(order.status)) {
                throw new AppError(
                    409,
                    `Order in ${order.status} status is not eligible for dispatch`,
                    DISPATCH_ERROR_CODES.ORDER_NOT_ELIGIBLE_FOR_DISPATCH
                );
            }

            // Re-check active delivery count inside the transaction before creating the offer.
            const activeOrderCount = await tx.order.count({
                where: {
                    riderId,
                    status: {
                        in: [...RIDER_ACTIVE_ORDER_STATUSES] as OrderStatus[]
                    }
                }
            });

            if (activeOrderCount >= DISPATCH_CONFIG.RIDER_MAX_ACTIVE_ORDERS) {
                throw new AppError(
                    409,
                    "Rider has reached maximum concurrent active deliveries",
                    DISPATCH_ERROR_CODES.RIDER_CAPACITY_EXCEEDED
                );
            }

            // Expire any overdue PENDING offer so the partial unique index won't block re-dispatch.
            await tx.deliveryOffer.updateMany({
                where: {
                    orderId,
                    status: DeliveryOfferStatus.PENDING,
                    expiresAt: { lte: now }
                },
                data: {
                    status: DeliveryOfferStatus.EXPIRED
                }
            });

            const existingPendingOffer = await tx.deliveryOffer.findFirst({
                where: {
                    orderId,
                    status: DeliveryOfferStatus.PENDING
                },
                select: { id: true }
            });

            if (existingPendingOffer) {
                throw new AppError(
                    409,
                    "An active pending delivery offer already exists for this order",
                    DISPATCH_ERROR_CODES.DUPLICATE_ACTIVE_OFFER
                );
            }

            return tx.deliveryOffer.create({
                data: {
                    orderId,
                    riderId,
                    status: DeliveryOfferStatus.PENDING,
                    expiresAt
                },
                select: {
                    id: true,
                    orderId: true,
                    riderId: true,
                    status: true,
                    expiresAt: true
                }
            });
        });

        logger.info(
            {
                offerId: offer.id,
                orderId: offer.orderId,
                riderId: offer.riderId,
                expiresAt: offer.expiresAt
            },
            "Delivery offer created"
        );

        return {
            ...offer,
            status: DeliveryOfferStatus.PENDING
        };
    } catch (error) {
        if (isUniqueConstraintError(error)) {
            logger.warn(
                { orderId, riderId },
                "Concurrent duplicate pending delivery offer prevented by unique index"
            );
            throw new AppError(
                409,
                "An active pending delivery offer already exists for this order",
                DISPATCH_ERROR_CODES.DUPLICATE_ACTIVE_OFFER
            );
        }
        throw error;
    }
}
