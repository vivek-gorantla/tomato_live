import { jest } from "@jest/globals";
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

describe("Phase 2 Edge Cases, Security Isolation & DB Invariants", () => {
    const runId = randomUUID().slice(0, 8);
    const createdUserIds: string[] = [];
    const createdRestaurantIds: string[] = [];

    let ownerId = "";
    let customerAToken = "";
    let customerBToken = "";
    let riderId = "";
    let adminToken = "";

    let restaurantId = "";
    let activeCategoryId = "";
    let inactiveCategoryItemId = "";
    let finiteItemId = "";
    let expensiveItemId = "";

    beforeAll(async () => {
        await prisma.$connect();
        await redis.connect();

        const [owner, custA, custB, rider, admin] = await Promise.all([
            prisma.user.create({
                data: {
                    name: "Edge Owner",
                    email: `edge-owner-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RESTAURANT,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Edge Customer A",
                    email: `edge-cust-a-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.CUSTOMER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Edge Customer B",
                    email: `edge-cust-b-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.CUSTOMER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Edge Rider",
                    email: `edge-rider-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RIDER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Edge Admin",
                    email: `edge-admin-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.ADMIN,
                    status: UserStatus.ACTIVE
                }
            })
        ]);

        ownerId = owner.id;
        riderId = rider.id;
        createdUserIds.push(owner.id, custA.id, custB.id, rider.id, admin.id);

        customerAToken = issueToken(custA.id, Role.CUSTOMER);
        customerBToken = issueToken(custB.id, Role.CUSTOMER);
        adminToken = issueToken(admin.id, Role.ADMIN);

        const restaurant = await prisma.restaurant.create({
            data: {
                ownerId,
                name: `Edge Kitchen ${runId}`,
                address: "55 MG Road",
                isActive: true
            }
        });
        restaurantId = restaurant.id;
        createdRestaurantIds.push(restaurantId);

        const [activeCat, inactiveCat] = await Promise.all([
            prisma.menuCategory.create({
                data: { restaurantId, name: "Active", isActive: true }
            }),
            prisma.menuCategory.create({
                data: { restaurantId, name: "Archived", isActive: false }
            })
        ]);
        activeCategoryId = activeCat.id;

        const [finiteItem, inactiveCatItem, expensiveItem] = await Promise.all([
            prisma.menuItem.create({
                data: {
                    categoryId: activeCat.id,
                    name: "Limited Curry",
                    pricePaise: 20000,
                    stockQuantity: 10,
                    isAvailable: true
                }
            }),
            prisma.menuItem.create({
                data: {
                    categoryId: inactiveCat.id,
                    name: "Seasonal Special",
                    pricePaise: 15000,
                    stockQuantity: 5,
                    isAvailable: true
                }
            }),
            prisma.menuItem.create({
                data: {
                    categoryId: activeCat.id,
                    name: "Gold Plated Feast",
                    pricePaise: 100_000_000,
                    stockQuantity: 50,
                    isAvailable: true
                }
            })
        ]);

        finiteItemId = finiteItem.id;
        inactiveCategoryItemId = inactiveCatItem.id;
        expensiveItemId = expensiveItem.id;
    });

    afterAll(async () => {
        if (createdUserIds.length > 0) {
            await prisma.idempotencyRecord.deleteMany({
                where: { customerId: { in: createdUserIds } }
            });
        }
        if (createdRestaurantIds.length > 0) {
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

    it("scopes Idempotency-Key per customer so identical keys create independent orders", async () => {
        const sharedKey = `shared-idem-${runId}`;
        const payload = {
            restaurantId,
            deliveryAddress: "1 Shared Street",
            items: [{ menuItemId: finiteItemId, quantity: 1 }]
        };

        const [resA, resB] = await Promise.all([
            request(app)
                .post("/api/v1/orders")
                .set("Authorization", `Bearer ${customerAToken}`)
                .set("Idempotency-Key", sharedKey)
                .send(payload),
            request(app)
                .post("/api/v1/orders")
                .set("Authorization", `Bearer ${customerBToken}`)
                .set("Idempotency-Key", sharedKey)
                .send(payload)
        ]);

        expect(resA.status).toBe(201);
        expect(resB.status).toBe(201);
        expect(resA.body.data.order.id).not.toBe(resB.body.data.order.id);
    });

    it("rejects merged duplicate item quantities exceeding MAX_ITEM_QUANTITY (100)", async () => {
        const res = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerAToken}`)
            .set("Idempotency-Key", `merge-limit-${runId}`)
            .send({
                restaurantId,
                deliveryAddress: "2 Limit Road",
                items: [
                    { menuItemId: finiteItemId, quantity: 60 },
                    { menuItemId: finiteItemId, quantity: 50 }
                ]
            });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe("ORDER_QUANTITY_LIMIT_EXCEEDED");
    });

    it("rejects ordering items from an inactive menu category", async () => {
        const res = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerAToken}`)
            .set("Idempotency-Key", `inactive-cat-${runId}`)
            .send({
                restaurantId,
                deliveryAddress: "3 Category Lane",
                items: [{ menuItemId: inactiveCategoryItemId, quantity: 1 }]
            });

        expect(res.status).toBe(404);
        expect(res.body.code).toBe("MENU_ITEM_NOT_FOUND");
    });

    it("guards against INT32 overflow on order totals and rolls back stock cleanly", async () => {
        const beforeStock = (
            await prisma.menuItem.findUniqueOrThrow({ where: { id: expensiveItemId } })
        ).stockQuantity!;

        const res = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerAToken}`)
            .set("Idempotency-Key", `overflow-${runId}`)
            .send({
                restaurantId,
                deliveryAddress: "4 Billionaire Row",
                items: [{ menuItemId: expensiveItemId, quantity: 25 }]
            });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe("ORDER_AMOUNT_LIMIT_EXCEEDED");

        const afterStock = (
            await prisma.menuItem.findUniqueOrThrow({ where: { id: expensiveItemId } })
        ).stockQuantity!;
        expect(afterStock).toBe(beforeStock);
    });

    it("restores stock exactly once on concurrent double-cancel and blocks rider assignment on terminal orders", async () => {
        const beforeStock = (
            await prisma.menuItem.findUniqueOrThrow({ where: { id: finiteItemId } })
        ).stockQuantity!;

        const orderRes = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerAToken}`)
            .set("Idempotency-Key", `dbl-cancel-${runId}`)
            .send({
                restaurantId,
                deliveryAddress: "5 Cancel Ave",
                items: [{ menuItemId: finiteItemId, quantity: 2 }]
            });
        expect(orderRes.status).toBe(201);
        const orderId = orderRes.body.data.order.id as string;

        const [c1, c2] = await Promise.all([
            request(app)
                .post(`/api/v1/orders/${orderId}/cancel`)
                .set("Authorization", `Bearer ${customerAToken}`),
            request(app)
                .post(`/api/v1/orders/${orderId}/cancel`)
                .set("Authorization", `Bearer ${customerAToken}`)
        ]);

        expect([c1.status, c2.status].sort()).toEqual([200, 409]);

        const afterStock = (
            await prisma.menuItem.findUniqueOrThrow({ where: { id: finiteItemId } })
        ).stockQuantity!;
        expect(afterStock).toBe(beforeStock);

        // Assigning a rider to a CANCELLED order must fail with 409.
        const assignRes = await request(app)
            .patch(`/api/v1/orders/${orderId}/assign-rider`)
            .set("Authorization", `Bearer ${adminToken}`)
            .send({ riderId });
        expect(assignRes.status).toBe(409);
        expect(assignRes.body.code).toBe("RIDER_ASSIGNMENT_NOT_ALLOWED");
    });

    it("fails open to PostgreSQL when Redis menu cache errors", async () => {
        const getSpy = jest
            .spyOn(redis, "get")
            .mockRejectedValueOnce(new Error("Simulated Redis outage"));
        const setSpy = jest
            .spyOn(redis, "set")
            .mockRejectedValueOnce(new Error("Simulated Redis outage"));

        try {
            const res = await request(app).get(`/api/v1/restaurants/${restaurantId}/menu`);
            expect(res.status).toBe(200);
            expect(res.body.data.restaurant.id).toBe(restaurantId);
            expect(res.body.data.categories).toHaveLength(1);
        } finally {
            getSpy.mockRestore();
            setSpy.mockRestore();
        }
    });

    it("enforces PostgreSQL CHECK constraints directly at the database layer", async () => {
        await expect(
            prisma.menuItem.create({
                data: {
                    categoryId: activeCategoryId,
                    name: "Negative Price Test",
                    pricePaise: -100
                }
            })
        ).rejects.toThrow();

        await expect(
            prisma.menuItem.create({
                data: {
                    categoryId: activeCategoryId,
                    name: "Negative Stock Test",
                    pricePaise: 1000,
                    stockQuantity: -1
                }
            })
        ).rejects.toThrow();
    });
});
