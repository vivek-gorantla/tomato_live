import { randomUUID } from "node:crypto";
import {
    DeliveryOfferStatus,
    RiderStatus,
    Role,
    UserStatus
} from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { redis } from "../../config/redis.js";
import { signAccessToken } from "../../lib/jwt.js";
import { AppError } from "../../shared/errors/app-error.js";
import {
    RIDER_ERROR_CODES,
    RIDER_HEARTBEAT_TTL_SECONDS,
    RIDER_REDIS_KEYS
} from "../riders/rider.constants.js";
import { TRACKING_CONFIG, TRACKING_REDIS_KEYS } from "../tracking/tracking.constants.js";
import type { OrderDetail } from "../orders/order.types.js";
import type { EvalActorsInput } from "./compat.schema.js";

function issueToken(userId: string, role: Role): string {
    return signAccessToken({
        sub: userId,
        role,
        sid: randomUUID()
    }).token;
}

function jitterCoord(base: number, maxDelta: number): number {
    return base + (Math.random() * 2 - 1) * maxDelta;
}

export interface EvalActorsResponse {
    riders: Array<{ id: string; profile_id: string; token: string; capacity: number }>;
    restaurants: Array<{
        id: string;
        owner_id: string;
        menu_item_id: string;
        token: string;
    }>;
    customers: Array<{ id: string; token: string }>;
}

/**
 * Provisions test actors (riders, restaurants, customers) near a coordinate
 * and seeds rider locations + heartbeats in Redis for immediate dispatch readiness.
 */
export async function provisionEvalActors(
    input: EvalActorsInput
): Promise<EvalActorsResponse> {
    const runId = randomUUID().slice(0, 8);
    const { lat, lng } = input.near;
    const riderCapacity = input.rider_capacity;

    const riders: EvalActorsResponse["riders"] = [];
    const restaurants: EvalActorsResponse["restaurants"] = [];
    const customers: EvalActorsResponse["customers"] = [];

    // 1. Customers
    for (let i = 0; i < input.customers; i++) {
        const user = await prisma.user.create({
            data: {
                name: `Eval Customer ${runId}-${i}`,
                email: `eval-cust-${runId}-${i}-${randomUUID().slice(0, 6)}@eval.tomato.local`,
                passwordHash: "eval-no-password-login",
                role: Role.CUSTOMER,
                status: UserStatus.ACTIVE
            },
            select: { id: true }
        });
        customers.push({
            id: user.id,
            token: issueToken(user.id, Role.CUSTOMER)
        });
    }

    // 2. Restaurants (owner + restaurant + default category + default menu item)
    for (let i = 0; i < input.restaurants; i++) {
        const owner = await prisma.user.create({
            data: {
                name: `Eval Restaurant Owner ${runId}-${i}`,
                email: `eval-rest-${runId}-${i}-${randomUUID().slice(0, 6)}@eval.tomato.local`,
                passwordHash: "eval-no-password-login",
                role: Role.RESTAURANT,
                status: UserStatus.ACTIVE
            },
            select: { id: true }
        });

        const restLat = jitterCoord(lat, 0.005);
        const restLng = jitterCoord(lng, 0.005);

        const restaurant = await prisma.restaurant.create({
            data: {
                ownerId: owner.id,
                name: `Eval Kitchen ${runId}-${i}`,
                address: `Eval Street ${i + 1}`,
                latitude: restLat,
                longitude: restLng,
                isActive: true,
                menuCategories: {
                    create: {
                        name: "Signature",
                        sortOrder: 1,
                        isActive: true,
                        items: {
                            create: {
                                name: "Tomato Special Meal",
                                description: "Default menu item for automated evaluation",
                                pricePaise: 25000,
                                stockQuantity: null,
                                isAvailable: true
                            }
                        }
                    }
                }
            },
            select: {
                id: true,
                menuCategories: {
                    take: 1,
                    select: {
                        items: {
                            take: 1,
                            select: { id: true }
                        }
                    }
                }
            }
        });

        restaurants.push({
            id: restaurant.id,
            owner_id: owner.id,
            menu_item_id: restaurant.menuCategories[0].items[0].id,
            token: issueToken(owner.id, Role.RESTAURANT)
        });
    }

    // 3. Riders (user + RiderProfile + Redis GEO + 60s heartbeat + meta hash)
    const nowMs = String(Date.now());
    const redisPipeline = redis.pipeline();

    for (let i = 0; i < input.riders; i++) {
        const suffix = `${runId}-${i}-${randomUUID().slice(0, 6)}`;
        const user = await prisma.user.create({
            data: {
                name: `Eval Rider ${runId}-${i}`,
                email: `eval-rider-${suffix}@eval.tomato.local`,
                passwordHash: "eval-no-password-login",
                role: Role.RIDER,
                status: UserStatus.ACTIVE
            },
            select: { id: true }
        });

        const profile = await prisma.riderProfile.create({
            data: {
                userId: user.id,
                licenceNumber: `EVAL-LIC-${suffix}`,
                vehicleModel: "Eval Bike",
                vehicleRegistration: `EVAL-REG-${suffix}`,
                capacity: riderCapacity,
                status: RiderStatus.AVAILABLE
            },
            select: { id: true, capacity: true }
        });

        const riderLat = jitterCoord(lat, 0.008);
        const riderLng = jitterCoord(lng, 0.008);

        redisPipeline.geoadd(RIDER_REDIS_KEYS.LOCATIONS, riderLng, riderLat, profile.id);
        redisPipeline.set(
            RIDER_REDIS_KEYS.heartbeat(profile.id),
            nowMs,
            "EX",
            RIDER_HEARTBEAT_TTL_SECONDS
        );
        redisPipeline.hset(TRACKING_REDIS_KEYS.riderMeta(profile.id), {
            latitude: String(riderLat),
            longitude: String(riderLng),
            heading: "",
            speedMps: "",
            accuracyM: "",
            updatedAt: nowMs
        });
        redisPipeline.expire(
            TRACKING_REDIS_KEYS.riderMeta(profile.id),
            TRACKING_CONFIG.RIDER_META_TTL_SECONDS
        );

        riders.push({
            id: user.id,
            profile_id: profile.id,
            token: issueToken(user.id, Role.RIDER),
            capacity: profile.capacity
        });
    }

    if (input.riders > 0) {
        await redisPipeline.exec();
    }

    return { riders, restaurants, customers };
}

export async function resolveAuthorizedRiderProfile(
    riderParamId: string,
    actor: { id: string; role: Role }
): Promise<{ id: string; userId: string; status: RiderStatus; capacity: number }> {
    const profile = await prisma.riderProfile.findFirst({
        where: {
            OR: [{ userId: riderParamId }, { id: riderParamId }]
        },
        select: {
            id: true,
            userId: true,
            status: true,
            capacity: true
        }
    });

    if (!profile) {
        throw new AppError(
            404,
            "Rider profile not found",
            RIDER_ERROR_CODES.RIDER_PROFILE_NOT_FOUND
        );
    }

    if (actor.role !== Role.ADMIN && profile.userId !== actor.id) {
        throw new AppError(
            403,
            "You do not have permission to act for this rider",
            RIDER_ERROR_CODES.UNAUTHORIZED_RIDER
        );
    }

    return profile;
}

export async function listPendingOffersForRider(
    riderParamId: string,
    actor: { id: string; role: Role }
): Promise<
    Array<{
        offer_id: string;
        order_id: string;
        status: DeliveryOfferStatus;
        expires_at: string;
    }>
> {
    const profile = await resolveAuthorizedRiderProfile(riderParamId, actor);

    const offers = await prisma.deliveryOffer.findMany({
        where: {
            riderId: profile.userId,
            status: DeliveryOfferStatus.PENDING,
            expiresAt: { gt: new Date() }
        },
        orderBy: { createdAt: "asc" },
        select: {
            id: true,
            orderId: true,
            status: true,
            expiresAt: true
        }
    });

    return offers.map((offer) => ({
        offer_id: offer.id,
        order_id: offer.orderId,
        status: offer.status,
        expires_at: offer.expiresAt.toISOString()
    }));
}

export function formatCompatOrder(order: OrderDetail) {
    return {
        ...order,
        total: order.totalAmountPaise,
        customer_id: order.customerId,
        restaurant_id: order.restaurantId,
        rider_id: order.riderId,
        delivery_address: order.deliveryAddress
    };
}
