import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../src/app.js";
import { prisma } from "../src/config/database.js";
import { redis } from "../src/config/redis.js";
import { signAccessToken } from "../src/lib/jwt.js";
import { OrderStatus, Role, UserStatus } from "../src/generated/prisma/enums.js";
import { RESTAURANT_REDIS_KEYS } from "../src/modules/restaurants/restaurant.constants.js";

function issueToken(userId: string, role: Role): string {
    return signAccessToken({
        sub: userId,
        role,
        sid: randomUUID()
    }).token;
}

describe("Order Lifecycle, State Machine, Audit History & Stock Restoration", () => {
    const runId = randomUUID().slice(0, 8);
    const createdUserIds: string[] = [];
    const createdRestaurantIds: string[] = [];

    let ownerAToken = "";
    let ownerBToken = "";
    let customerToken = "";
    let customerId = "";
    let riderAToken = "";
    let riderAId = "";
    let riderBToken = "";
    let adminToken = "";

    let restaurantId = "";
    let limitedItemId = "";
    let unlimitedItemId = "";

    async function placeTestOrder(qtyLimited = 1, qtyUnlimited = 1): Promise<string> {
        const res = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", `lc-${randomUUID()}`)
            .send({
                restaurantId,
                deliveryAddress: "24 Indiranagar 12th Main",
                items: [
                    { menuItemId: limitedItemId, quantity: qtyLimited },
                    { menuItemId: unlimitedItemId, quantity: qtyUnlimited }
                ]
            });

        expect(res.status).toBe(201);
        return res.body.data.order.id as string;
    }

    beforeAll(async () => {
        await prisma.$connect();
        await redis.connect();

        const [ownerA, ownerB, customer, riderA, riderB, admin] = await Promise.all([
            prisma.user.create({
                data: {
                    name: "Owner A",
                    email: `lc-owner-a-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RESTAURANT,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Owner B",
                    email: `lc-owner-b-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RESTAURANT,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Customer",
                    email: `lc-cust-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.CUSTOMER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Rider A",
                    email: `lc-rider-a-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RIDER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Rider B",
                    email: `lc-rider-b-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RIDER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Admin",
                    email: `lc-admin-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.ADMIN,
                    status: UserStatus.ACTIVE
                }
            })
        ]);

        createdUserIds.push(
            ownerA.id,
            ownerB.id,
            customer.id,
            riderA.id,
            riderB.id,
            admin.id
        );

        ownerAToken = issueToken(ownerA.id, Role.RESTAURANT);
        ownerBToken = issueToken(ownerB.id, Role.RESTAURANT);
        customerId = customer.id;
        customerToken = issueToken(customer.id, Role.CUSTOMER);
        riderAId = riderA.id;
        riderAToken = issueToken(riderA.id, Role.RIDER);
        riderBToken = issueToken(riderB.id, Role.RIDER);
        adminToken = issueToken(admin.id, Role.ADMIN);

        const restaurant = await prisma.restaurant.create({
            data: {
                ownerId: ownerA.id,
                name: `Lifecycle Kitchen ${runId}`,
                address: "100 Feet Road",
                isActive: true
            }
        });
        restaurantId = restaurant.id;
        createdRestaurantIds.push(restaurantId);

        const category = await prisma.menuCategory.create({
            data: { restaurantId, name: "Meals", sortOrder: 1 }
        });

        const [limited, unlimited] = await Promise.all([
            prisma.menuItem.create({
                data: {
                    categoryId: category.id,
                    name: "Biryani Combo",
                    pricePaise: 25000,
                    stockQuantity: 10,
                    isAvailable: true
                }
            }),
            prisma.menuItem.create({
                data: {
                    categoryId: category.id,
                    name: "Mint Chaas",
                    pricePaise: 5000,
                    stockQuantity: null,
                    isAvailable: true
                }
            })
        ]);

        limitedItemId = limited.id;
        unlimitedItemId = unlimited.id;
    });

    afterAll(async () => {
        if (createdUserIds.length > 0) {
            await prisma.idempotencyRecord.deleteMany({
                where: { customerId: { in: createdUserIds } }
            });
        }
        if (createdRestaurantIds.length > 0) {
            const orders = await prisma.order.findMany({
                where: { restaurantId: { in: createdRestaurantIds } },
                select: { id: true }
            });
            if (orders.length > 0) {
                await prisma.outboxEvent.deleteMany({
                    where: { aggregateId: { in: orders.map((o) => o.id) } }
                });
            }
            await prisma.order.deleteMany({
                where: { restaurantId: { in: createdRestaurantIds } }
            });
            await prisma.restaurant.deleteMany({
                where: { id: { in: createdRestaurantIds } }
            });
            await redis.del(
                ...createdRestaurantIds.map((id) => RESTAURANT_REDIS_KEYS.restaurantMenu(id))
            );
        }
        if (createdUserIds.length > 0) {
            await prisma.user.deleteMany({
                where: { id: { in: createdUserIds } }
            });
        }
        await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    });

    it("completes the full lifecycle with role enforcement and records audit history", async () => {
        const orderId = await placeTestOrder(1, 1);

        // Unauthorized attempts must fail cleanly.
        const custAccept = await request(app)
            .patch(`/api/v1/orders/${orderId}/accept`)
            .set("Authorization", `Bearer ${customerToken}`);
        expect(custAccept.status).toBe(403);

        const otherRestAccept = await request(app)
            .patch(`/api/v1/orders/${orderId}/accept`)
            .set("Authorization", `Bearer ${ownerBToken}`);
        expect(otherRestAccept.status).toBe(403);

        const skipToPreparing = await request(app)
            .patch(`/api/v1/orders/${orderId}/status`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({ status: OrderStatus.PREPARING });
        expect(skipToPreparing.status).toBe(409);
        expect(skipToPreparing.body.code).toBe("INVALID_STATUS_TRANSITION");

        // PLACED -> CONFIRMED
        const acceptRes = await request(app)
            .patch(`/api/v1/orders/${orderId}/accept`)
            .set("Authorization", `Bearer ${ownerAToken}`);
        expect(acceptRes.status).toBe(200);
        expect(acceptRes.body.data.order.status).toBe(OrderStatus.CONFIRMED);

        // CONFIRMED -> PREPARING
        const prepRes = await request(app)
            .patch(`/api/v1/orders/${orderId}/status`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({ status: OrderStatus.PREPARING, note: "Chef started cooking" });
        expect(prepRes.status).toBe(200);
        expect(prepRes.body.data.order.status).toBe(OrderStatus.PREPARING);

        // Customer cannot cancel once PREPARING.
        const lateCancel = await request(app)
            .post(`/api/v1/orders/${orderId}/cancel`)
            .set("Authorization", `Bearer ${customerToken}`)
            .send({ reason: "Changed mind" });
        expect(lateCancel.status).toBe(409);
        expect(lateCancel.body.code).toBe("INVALID_STATUS_TRANSITION");

        // PREPARING -> READY_FOR_PICKUP
        const readyRes = await request(app)
            .patch(`/api/v1/orders/${orderId}/status`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({ status: OrderStatus.READY_FOR_PICKUP });
        expect(readyRes.status).toBe(200);

        // Restaurant cannot mark OUT_FOR_DELIVERY.
        const restDispatch = await request(app)
            .patch(`/api/v1/orders/${orderId}/status`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({ status: OrderStatus.OUT_FOR_DELIVERY });
        expect(restDispatch.status).toBe(403);

        // Non-admin cannot assign rider; assigning CUSTOMER fails with 400.
        const nonAdminAssign = await request(app)
            .patch(`/api/v1/orders/${orderId}/assign-rider`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({ riderId: riderAId });
        expect(nonAdminAssign.status).toBe(403);

        const badRiderAssign = await request(app)
            .patch(`/api/v1/orders/${orderId}/assign-rider`)
            .set("Authorization", `Bearer ${adminToken}`)
            .send({ riderId: customerId });
        expect(badRiderAssign.status).toBe(400);
        expect(badRiderAssign.body.code).toBe("INVALID_RIDER");

        // ADMIN assigns Rider A.
        const assignRes = await request(app)
            .patch(`/api/v1/orders/${orderId}/assign-rider`)
            .set("Authorization", `Bearer ${adminToken}`)
            .send({ riderId: riderAId });
        expect(assignRes.status).toBe(200);
        expect(assignRes.body.data.order.riderId).toBe(riderAId);

        // Unassigned Rider B cannot pick up.
        const wrongRiderPickup = await request(app)
            .patch(`/api/v1/orders/${orderId}/status`)
            .set("Authorization", `Bearer ${riderBToken}`)
            .send({ status: OrderStatus.OUT_FOR_DELIVERY });
        expect(wrongRiderPickup.status).toBe(403);

        // Assigned Rider A: READY_FOR_PICKUP -> OUT_FOR_DELIVERY -> DELIVERED
        const pickupRes = await request(app)
            .patch(`/api/v1/orders/${orderId}/status`)
            .set("Authorization", `Bearer ${riderAToken}`)
            .send({ status: OrderStatus.OUT_FOR_DELIVERY });
        expect(pickupRes.status).toBe(200);

        const deliveredRes = await request(app)
            .patch(`/api/v1/orders/${orderId}/status`)
            .set("Authorization", `Bearer ${riderAToken}`)
            .send({ status: OrderStatus.DELIVERED });
        expect(deliveredRes.status).toBe(200);
        expect(deliveredRes.body.data.order.status).toBe(OrderStatus.DELIVERED);

        // Full audit history: PLACED, CONFIRMED, PREPARING, READY_FOR_PICKUP, rider assignment, OUT_FOR_DELIVERY, DELIVERED.
        const history = deliveredRes.body.data.order.statusHistory;
        expect(history).toHaveLength(7);

        // Terminal state cannot move back to PREPARING.
        const revertRes = await request(app)
            .patch(`/api/v1/orders/${orderId}/status`)
            .set("Authorization", `Bearer ${adminToken}`)
            .send({ status: OrderStatus.PREPARING });
        expect(revertRes.status).toBe(409);
        expect(revertRes.body.code).toBe("INVALID_STATUS_TRANSITION");
    });

    it("restores finite stock on reject and customer/restaurant cancel while leaving unlimited stock null", async () => {
        const beforeStock = (
            await prisma.menuItem.findUniqueOrThrow({ where: { id: limitedItemId } })
        ).stockQuantity!;

        // 1. Reject from PLACED restores stock.
        const orderToReject = await placeTestOrder(2, 1);
        const rejectRes = await request(app)
            .patch(`/api/v1/orders/${orderToReject}/reject`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({ reason: "Kitchen closing early" });
        expect(rejectRes.status).toBe(200);
        expect(rejectRes.body.data.order.status).toBe(OrderStatus.REJECTED);
        expect(rejectRes.body.data.order.rejectionReason).toBe("Kitchen closing early");

        // 2. Customer cancels from PLACED restores stock.
        const orderToCancel = await placeTestOrder(3, 1);
        const cancelRes = await request(app)
            .post(`/api/v1/orders/${orderToCancel}/cancel`)
            .set("Authorization", `Bearer ${customerToken}`)
            .send({ reason: "Ordered wrong address" });
        expect(cancelRes.status).toBe(200);
        expect(cancelRes.body.data.order.status).toBe(OrderStatus.CANCELLED);
        expect(cancelRes.body.data.order.cancellationReason).toBe("Ordered wrong address");

        // 3. Restaurant owner cancels from CONFIRMED restores stock.
        const orderConfCancel = await placeTestOrder(1, 1);
        await request(app)
            .patch(`/api/v1/orders/${orderConfCancel}/accept`)
            .set("Authorization", `Bearer ${ownerAToken}`);
        const restCancelRes = await request(app)
            .post(`/api/v1/orders/${orderConfCancel}/cancel`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({ reason: "Power outage" });
        expect(restCancelRes.status).toBe(200);

        const [afterLimited, afterUnlimited] = await Promise.all([
            prisma.menuItem.findUniqueOrThrow({ where: { id: limitedItemId } }),
            prisma.menuItem.findUniqueOrThrow({ where: { id: unlimitedItemId } })
        ]);
        expect(afterLimited.stockQuantity).toBe(beforeStock);
        expect(afterUnlimited.stockQuantity).toBeNull();
    });

    it("prevents corrupting status history or double-restocking during concurrent accept vs reject", async () => {
        const beforeStock = (
            await prisma.menuItem.findUniqueOrThrow({ where: { id: limitedItemId } })
        ).stockQuantity!;

        const orderId = await placeTestOrder(2, 1);

        const [acceptRes, rejectRes] = await Promise.all([
            request(app)
                .patch(`/api/v1/orders/${orderId}/accept`)
                .set("Authorization", `Bearer ${ownerAToken}`),
            request(app)
                .patch(`/api/v1/orders/${orderId}/reject`)
                .set("Authorization", `Bearer ${ownerAToken}`)
                .send({ reason: "Race reject" })
        ]);

        const statuses = [acceptRes.status, rejectRes.status].sort();
        expect(statuses).toEqual([200, 409]);

        const finalOrder = await prisma.order.findUniqueOrThrow({
            where: { id: orderId },
            include: { statusHistory: true }
        });
        // Exactly 2 history entries: initial PLACED + winning transition.
        expect(finalOrder.statusHistory).toHaveLength(2);

        const finalLimited = await prisma.menuItem.findUniqueOrThrow({
            where: { id: limitedItemId }
        });
        if (finalOrder.status === OrderStatus.REJECTED) {
            expect(finalLimited.stockQuantity).toBe(beforeStock);
        } else {
            expect(finalOrder.status).toBe(OrderStatus.CONFIRMED);
            expect(finalLimited.stockQuantity).toBe(beforeStock - 2);
        }
    });
});
