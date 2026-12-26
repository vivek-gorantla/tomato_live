import { Prisma } from "../../generated/prisma/client.js";
import {
    DeliveryOfferStatus,
    OrderStatus,
    OutboxStatus,
    RiderStatus,
    Role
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
import {
    ensureDeliveryAssignedInTx,
    publishDeliveryLifecycleUpdateSafely
} from "../tracking/delivery.service.js";
import {
    notifyOfferCreatedSafely,
    notifyOfferExpiredSafely
} from "./notifications/rider-notification.service.js";
import {
    DISPATCH_CONFIG,
    DISPATCH_ERROR_CODES,
    DISPATCH_EVENTS
} from "./dispatch.constants.js";
import type {
    AcceptDeliveryOfferInput,
    AcceptDeliveryOfferResult,
    CreateDeliveryOfferInput,
    DeliveryOfferResult,
    ExpireDeliveryOfferResult,
    RejectDeliveryOfferInput,
    RejectDeliveryOfferResult
} from "./dispatch.types.js";

const DISPATCHABLE_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
    OrderStatus.READY_FOR_PICKUP
]);

function isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

// Consistent lock order across dispatch transactions to prevent deadlocks:
// always lock orders row first, then rider_profiles row.
async function lockOrderAndRiderRows(
    tx: Prisma.TransactionClient,
    orderId: string,
    riderUserId: string
): Promise<void> {
    await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM orders
        WHERE id = ${orderId}::uuid
        FOR UPDATE
    `;

    await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM rider_profiles
        WHERE "userId" = ${riderUserId}::uuid
        FOR UPDATE
    `;
}

async function enqueueRedispatchOutboxEvent(
    tx: Prisma.TransactionClient,
    orderId: string,
    reason: "OFFER_REJECTED" | "OFFER_EXPIRED"
): Promise<void> {
    await tx.outboxEvent.create({
        data: {
            eventType: DISPATCH_EVENTS.REDISPATCH_ORDER,
            aggregateId: orderId,
            payload: { orderId, reason },
            status: OutboxStatus.PENDING
        }
    });
}

function assertRiderRoleForOfferAction(
    actor: { id: string; role: Role },
    offerId: string,
    action: "accept" | "reject"
): void {
    if (actor.role !== Role.RIDER) {
        logger.warn(
            { userId: actor.id, role: actor.role, offerId, action },
            "Security event: unauthorized role attempted delivery offer action"
        );
        throw new AppError(
            403,
            `Only riders can ${action} delivery offers`,
            RIDER_ERROR_CODES.UNAUTHORIZED_RIDER
        );
    }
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

    try {
        const offer = await prisma.$transaction(async (tx) => {
            await lockOrderAndRiderRows(tx, orderId, riderId);

            // Compute timestamps after acquiring locks so expiry comparisons reflect commit order.
            const now = new Date();
            const expiresAt = new Date(
                now.getTime() + DISPATCH_CONFIG.OFFER_EXPIRY_SECONDS * 1000
            );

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

            const riderProfile = await tx.riderProfile.findUnique({
                where: { userId: riderId },
                select: { capacity: true }
            });
            const maxActiveOrders =
                riderProfile?.capacity ?? DISPATCH_CONFIG.RIDER_MAX_ACTIVE_ORDERS;

            const activeOrderCount = await tx.order.count({
                where: {
                    riderId,
                    status: {
                        in: [...RIDER_ACTIVE_ORDER_STATUSES] as OrderStatus[]
                    }
                }
            });

            if (activeOrderCount >= maxActiveOrders) {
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

            const createdOffer = await tx.deliveryOffer.create({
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

            // Persist OFFER_CREATED in the same transaction so scheduling the expiry job is crash-safe.
            await tx.outboxEvent.create({
                data: {
                    eventType: DISPATCH_EVENTS.OFFER_CREATED,
                    aggregateId: createdOffer.id,
                    payload: {
                        offerId: createdOffer.id,
                        orderId: createdOffer.orderId,
                        riderId: createdOffer.riderId,
                        expiresAt: createdOffer.expiresAt.toISOString()
                    },
                    status: OutboxStatus.PENDING
                }
            });

            return createdOffer;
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

        const result: DeliveryOfferResult = {
            ...offer,
            status: DeliveryOfferStatus.PENDING
        };

        await notifyOfferCreatedSafely(offer.riderId, result);

        return result;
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

export async function acceptDeliveryOffer(
    input: AcceptDeliveryOfferInput
): Promise<AcceptDeliveryOfferResult> {
    const { offerId, actor } = input;

    assertRiderRoleForOfferAction(actor, offerId, "accept");

    const offerMeta = await prisma.deliveryOffer.findUnique({
        where: { id: offerId },
        select: {
            id: true,
            orderId: true,
            riderId: true
        }
    });

    if (!offerMeta) {
        throw new AppError(
            404,
            "Delivery offer not found",
            DISPATCH_ERROR_CODES.OFFER_NOT_FOUND
        );
    }

    if (offerMeta.riderId !== actor.id) {
        logger.warn(
            { offerId, actorId: actor.id, offerRiderId: offerMeta.riderId },
            "Security event: rider attempted to accept another rider's delivery offer"
        );
        throw new AppError(
            403,
            "You do not have permission to accept this delivery offer",
            RIDER_ERROR_CODES.UNAUTHORIZED_RIDER
        );
    }

    try {
        const outcome = await prisma.$transaction(async (tx) => {
            await lockOrderAndRiderRows(tx, offerMeta.orderId, actor.id);

            // Compute now after acquiring locks to serialize expiry checks accurately.
            const now = new Date();

            const offer = await tx.deliveryOffer.findUnique({
                where: { id: offerId },
                select: {
                    id: true,
                    orderId: true,
                    riderId: true,
                    status: true,
                    expiresAt: true
                }
            });

            if (!offer) {
                throw new AppError(
                    404,
                    "Delivery offer not found",
                    DISPATCH_ERROR_CODES.OFFER_NOT_FOUND
                );
            }

            if (offer.status === DeliveryOfferStatus.EXPIRED) {
                throw new AppError(
                    409,
                    "Delivery offer has expired",
                    DISPATCH_ERROR_CODES.OFFER_EXPIRED
                );
            }

            if (offer.status !== DeliveryOfferStatus.PENDING) {
                throw new AppError(
                    409,
                    `Delivery offer has already been ${offer.status.toLowerCase()}`,
                    DISPATCH_ERROR_CODES.OFFER_ALREADY_RESPONDED
                );
            }

            if (offer.expiresAt <= now) {
                // Return cleanly so the transaction commits EXPIRED + REDISPATCH_ORDER instead of rolling back.
                const expiredUpdate = await tx.deliveryOffer.updateMany({
                    where: {
                        id: offer.id,
                        status: DeliveryOfferStatus.PENDING
                    },
                    data: {
                        status: DeliveryOfferStatus.EXPIRED
                    }
                });
                if (expiredUpdate.count === 1) {
                    await enqueueRedispatchOutboxEvent(tx, offer.orderId, "OFFER_EXPIRED");
                }
                return { kind: "expired" as const };
            }

            const order = await tx.order.findUnique({
                where: { id: offer.orderId },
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

            const riderProfile = await tx.riderProfile.findUnique({
                where: { userId: actor.id },
                select: {
                    id: true,
                    status: true,
                    capacity: true
                }
            });

            if (!riderProfile) {
                throw new AppError(
                    404,
                    "Rider profile not found",
                    RIDER_ERROR_CODES.RIDER_PROFILE_NOT_FOUND
                );
            }

            if (riderProfile.status === RiderStatus.OFFLINE) {
                throw new AppError(
                    409,
                    "Rider must be online to accept delivery offers",
                    RIDER_ERROR_CODES.RIDER_NOT_ONLINE
                );
            }

            const maxActiveOrders =
                riderProfile.capacity ?? DISPATCH_CONFIG.RIDER_MAX_ACTIVE_ORDERS;

            const activeOrderCount = await tx.order.count({
                where: {
                    riderId: actor.id,
                    status: {
                        in: [...RIDER_ACTIVE_ORDER_STATUSES] as OrderStatus[]
                    }
                }
            });

            if (activeOrderCount >= maxActiveOrders) {
                throw new AppError(
                    409,
                    "Rider has reached maximum concurrent active deliveries",
                    DISPATCH_ERROR_CODES.RIDER_CAPACITY_EXCEEDED
                );
            }

            const acceptedOfferUpdate = await tx.deliveryOffer.updateMany({
                where: {
                    id: offer.id,
                    riderId: actor.id,
                    status: DeliveryOfferStatus.PENDING,
                    expiresAt: { gt: now }
                },
                data: {
                    status: DeliveryOfferStatus.ACCEPTED,
                    respondedAt: now
                }
            });

            if (acceptedOfferUpdate.count !== 1) {
                throw new AppError(
                    409,
                    "Delivery offer could not be accepted because it changed concurrently",
                    DISPATCH_ERROR_CODES.OFFER_ALREADY_RESPONDED
                );
            }

            // Keep order status as READY_FOR_PICKUP; transition to OUT_FOR_DELIVERY happens on pickup.
            const orderAssignment = await tx.order.updateMany({
                where: {
                    id: order.id,
                    riderId: null,
                    status: OrderStatus.READY_FOR_PICKUP
                },
                data: {
                    riderId: actor.id
                }
            });

            if (orderAssignment.count !== 1) {
                throw new AppError(
                    409,
                    "Order was assigned or modified concurrently",
                    DISPATCH_ERROR_CODES.ORDER_ALREADY_ASSIGNED
                );
            }

            await ensureDeliveryAssignedInTx(tx, {
                orderId: order.id,
                riderUserId: actor.id,
                riderProfileId: riderProfile.id,
                now
            });

            await tx.orderStatusHistory.create({
                data: {
                    orderId: order.id,
                    previousStatus: OrderStatus.READY_FOR_PICKUP,
                    newStatus: OrderStatus.READY_FOR_PICKUP,
                    changedBy: actor.id,
                    note: `Accepted delivery offer ${offer.id}`
                }
            });

            return {
                kind: "accepted" as const,
                riderProfileId: riderProfile.id,
                result: {
                    offer: {
                        id: offer.id,
                        orderId: offer.orderId,
                        riderId: actor.id,
                        status: DeliveryOfferStatus.ACCEPTED,
                        respondedAt: now
                    },
                    order: {
                        id: order.id,
                        status: OrderStatus.READY_FOR_PICKUP,
                        riderId: actor.id
                    }
                }
            };
        });

        if (outcome.kind === "expired") {
            logger.info(
                { offerId, orderId: offerMeta.orderId, riderId: actor.id },
                "Delivery offer expired before acceptance; redispatch queued"
            );
            await notifyOfferExpiredSafely(actor.id, offerId, offerMeta.orderId);
            throw new AppError(
                409,
                "Delivery offer has expired",
                DISPATCH_ERROR_CODES.OFFER_EXPIRED
            );
        }

        await publishDeliveryLifecycleUpdateSafely({
            orderId: outcome.result.order.id,
            orderStatus: OrderStatus.READY_FOR_PICKUP,
            deliveryStatus: "ASSIGNED",
            riderProfileId: outcome.riderProfileId,
            isTerminal: false,
            eventAt: outcome.result.offer.respondedAt
        });

        logger.info(
            {
                offerId: outcome.result.offer.id,
                orderId: outcome.result.order.id,
                riderId: actor.id
            },
            "Delivery offer accepted and order assigned"
        );

        return outcome.result;
    } catch (error) {
        if (isUniqueConstraintError(error)) {
            logger.warn(
                { offerId, orderId: offerMeta.orderId, riderId: actor.id },
                "Concurrent accepted delivery offer prevented by unique index"
            );
            throw new AppError(
                409,
                "Order already has an accepted delivery offer",
                DISPATCH_ERROR_CODES.ORDER_ALREADY_ASSIGNED
            );
        }
        throw error;
    }
}

export async function rejectDeliveryOffer(
    input: RejectDeliveryOfferInput
): Promise<RejectDeliveryOfferResult> {
    const { offerId, actor } = input;

    assertRiderRoleForOfferAction(actor, offerId, "reject");

    const offerMeta = await prisma.deliveryOffer.findUnique({
        where: { id: offerId },
        select: {
            id: true,
            orderId: true,
            riderId: true
        }
    });

    if (!offerMeta) {
        throw new AppError(
            404,
            "Delivery offer not found",
            DISPATCH_ERROR_CODES.OFFER_NOT_FOUND
        );
    }

    if (offerMeta.riderId !== actor.id) {
        logger.warn(
            { offerId, actorId: actor.id, offerRiderId: offerMeta.riderId },
            "Security event: rider attempted to reject another rider's delivery offer"
        );
        throw new AppError(
            403,
            "You do not have permission to reject this delivery offer",
            RIDER_ERROR_CODES.UNAUTHORIZED_RIDER
        );
    }

    const outcome = await prisma.$transaction(async (tx) => {
        await lockOrderAndRiderRows(tx, offerMeta.orderId, actor.id);

        const now = new Date();

        const offer = await tx.deliveryOffer.findUnique({
            where: { id: offerId },
            select: {
                id: true,
                orderId: true,
                riderId: true,
                status: true,
                expiresAt: true
            }
        });

        if (!offer) {
            throw new AppError(
                404,
                "Delivery offer not found",
                DISPATCH_ERROR_CODES.OFFER_NOT_FOUND
            );
        }

        if (offer.status === DeliveryOfferStatus.EXPIRED) {
            throw new AppError(
                409,
                "Delivery offer has expired",
                DISPATCH_ERROR_CODES.OFFER_EXPIRED
            );
        }

        if (offer.status !== DeliveryOfferStatus.PENDING) {
            throw new AppError(
                409,
                `Delivery offer has already been ${offer.status.toLowerCase()}`,
                DISPATCH_ERROR_CODES.OFFER_ALREADY_RESPONDED
            );
        }

        if (offer.expiresAt <= now) {
            const expiredUpdate = await tx.deliveryOffer.updateMany({
                where: {
                    id: offer.id,
                    status: DeliveryOfferStatus.PENDING
                },
                data: {
                    status: DeliveryOfferStatus.EXPIRED
                }
            });
            if (expiredUpdate.count === 1) {
                await enqueueRedispatchOutboxEvent(tx, offer.orderId, "OFFER_EXPIRED");
            }
            return { kind: "expired" as const };
        }

        const rejectedUpdate = await tx.deliveryOffer.updateMany({
            where: {
                id: offer.id,
                riderId: actor.id,
                status: DeliveryOfferStatus.PENDING,
                expiresAt: { gt: now }
            },
            data: {
                status: DeliveryOfferStatus.REJECTED,
                respondedAt: now
            }
        });

        if (rejectedUpdate.count !== 1) {
            throw new AppError(
                409,
                "Delivery offer could not be rejected because it changed concurrently",
                DISPATCH_ERROR_CODES.OFFER_ALREADY_RESPONDED
            );
        }

        await enqueueRedispatchOutboxEvent(tx, offer.orderId, "OFFER_REJECTED");

        return {
            kind: "rejected" as const,
            result: {
                offer: {
                    id: offer.id,
                    orderId: offer.orderId,
                    riderId: actor.id,
                    status: DeliveryOfferStatus.REJECTED,
                    respondedAt: now
                }
            }
        };
    });

    if (outcome.kind === "expired") {
        logger.info(
            { offerId, orderId: offerMeta.orderId, riderId: actor.id },
            "Delivery offer expired before rejection; redispatch queued"
        );
        await notifyOfferExpiredSafely(actor.id, offerId, offerMeta.orderId);
        throw new AppError(
            409,
            "Delivery offer has expired",
            DISPATCH_ERROR_CODES.OFFER_EXPIRED
        );
    }

    logger.info(
        { offerId, orderId: offerMeta.orderId, riderId: actor.id },
        "Delivery offer rejected; redispatch queued"
    );

    return outcome.result;
}

export async function expireDeliveryOffer(
    offerId: string
): Promise<ExpireDeliveryOfferResult> {
    const offerMeta = await prisma.deliveryOffer.findUnique({
        where: { id: offerId },
        select: {
            id: true,
            orderId: true,
            riderId: true
        }
    });

    if (!offerMeta) {
        logger.debug({ offerId }, "Skipping expiry for missing delivery offer");
        return { expired: false };
    }

    const result = await prisma.$transaction(async (tx) => {
        await lockOrderAndRiderRows(tx, offerMeta.orderId, offerMeta.riderId);

        const now = new Date();

        const offer = await tx.deliveryOffer.findUnique({
            where: { id: offerId },
            select: {
                id: true,
                orderId: true,
                status: true,
                expiresAt: true
            }
        });

        if (!offer || offer.status !== DeliveryOfferStatus.PENDING || offer.expiresAt > now) {
            return { expired: false as const };
        }

        const expiredUpdate = await tx.deliveryOffer.updateMany({
            where: {
                id: offer.id,
                status: DeliveryOfferStatus.PENDING,
                expiresAt: { lte: now }
            },
            data: {
                status: DeliveryOfferStatus.EXPIRED
            }
        });

        if (expiredUpdate.count !== 1) {
            return { expired: false as const };
        }

        await enqueueRedispatchOutboxEvent(tx, offer.orderId, "OFFER_EXPIRED");

        return {
            expired: true as const,
            orderId: offer.orderId
        };
    });

    if (result.expired) {
        logger.info(
            { offerId, orderId: result.orderId, riderId: offerMeta.riderId },
            "Delivery offer expired; redispatch queued"
        );
        await notifyOfferExpiredSafely(offerMeta.riderId, offerId, result.orderId);
    }

    return result;
}
