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

describe("Order Retrieval, Pagination, Filtering & Role Scoping", () => {
    const runId = randomUUID().slice(0, 8);
    const createdUserIds: string[] = [];
    const createdRestaurantIds: string[] = [];

    let ownerAToken = "";
    let ownerBToken = "";
    let customerAToken = "";
    let customerBToken = "";
    let riderAToken = "";
    let riderAId = "";
    let riderBToken = "";
    let adminToken = "";

    let restaurantAId = "";
    let restaurantBId = "";
    let itemAId = "";
    let itemBId = "";

    let orderA1Id = "";
    let orderA2Id = "";
    let orderB1Id = "";

    async function createOrder(
        customerToken: string,
        restaurantId: string,
        menuItemId: string,
        address: string
    ): Promise<string> {
        const res = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", `ret-${randomUUID()}`)
            .send({
                restaurantId,
                deliveryAddress: address,
                items: [{ menuItemId, quantity: 1 }]
            });
        expect(res.status).toBe(201);
        return res.body.data.order.id as string;
    }

    beforeAll(async () => {
        await prisma.$connect();
        await redis.connect();

        const [ownerA, ownerB, custA, custB, riderA, riderB, admin] = await Promise.all([
            prisma.user.create({
                data: {
                    name: "Ret Owner A",
                    email: `ret-owner-a-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RESTAURANT,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Ret Owner B",
                    email: `ret-owner-b-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RESTAURANT,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Ret Customer A",
                    email: `ret-cust-a-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.CUSTOMER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Ret Customer B",
                    email: `ret-cust-b-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.CUSTOMER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Ret Rider A",
                    email: `ret-rider-a-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RIDER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Ret Rider B",
                    email: `ret-rider-b-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RIDER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Ret Admin",
                    email: `ret-admin-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.ADMIN,
                    status: UserStatus.ACTIVE
                }
            })
        ]);

        createdUserIds.push(
            ownerA.id,
            ownerB.id,
            custA.id,
            custB.id,
            riderA.id,
            riderB.id,
            admin.id
        );

        ownerAToken = issueToken(ownerA.id, Role.RESTAURANT);
        ownerBToken = issueToken(ownerB.id, Role.RESTAURANT);
        customerAToken = issueToken(custA.id, Role.CUSTOMER);
        customerBToken = issueToken(custB.id, Role.CUSTOMER);
        riderAId = riderA.id;
        riderAToken = issueToken(riderA.id, Role.RIDER);
        riderBToken = issueToken(riderB.id, Role.RIDER);
        adminToken = issueToken(admin.id, Role.ADMIN);

        const [restA, restB] = await Promise.all([
            prisma.restaurant.create({
                data: {
                    ownerId: ownerA.id,
                    name: `Alpha Bites ${runId}`,
                    address: "1 Alpha St",
                    isActive: true
                }
            }),
            prisma.restaurant.create({
                data: {
                    ownerId: ownerB.id,
                    name: `Beta Bites ${runId}`,
                    address: "2 Beta St",
                    isActive: true
                }
            })
        ]);

        restaurantAId = restA.id;
        restaurantBId = restB.id;
        createdRestaurantIds.push(restaurantAId, restaurantBId);

        const [catA, catB] = await Promise.all([
            prisma.menuCategory.create({
                data: { restaurantId: restaurantAId, name: "Starters" }
            }),
            prisma.menuCategory.create({
                data: { restaurantId: restaurantBId, name: "Bowls" }
            })
        ]);

        const [itemA, itemB] = await Promise.all([
            prisma.menuItem.create({
                data: {
                    categoryId: catA.id,
                    name: "Paneer Tikka",
                    pricePaise: 22000,
                    stockQuantity: null,
                    isAvailable: true
                }
            }),
            prisma.menuItem.create({
                data: {
                    categoryId: catB.id,
                    name: "Poke Bowl",
                    pricePaise: 32000,
                    stockQuantity: null,
                    isAvailable: true
                }
            })
        ]);

        itemAId = itemA.id;
        itemBId = itemB.id;

        // Seed 3 orders:
        // - orderA1: Customer A at Restaurant A (CONFIRMED, assigned to Rider A)
        // - orderA2: Customer A at Restaurant A (PLACED)
        // - orderB1: Customer B at Restaurant B (PLACED)
        orderA1Id = await createOrder(customerAToken, restaurantAId, itemAId, "Addr A1");
        orderA2Id = await createOrder(customerAToken, restaurantAId, itemAId, "Addr A2");
        orderB1Id = await createOrder(customerBToken, restaurantBId, itemBId, "Addr B1");

        await request(app)
            .patch(`/api/v1/orders/${orderA1Id}/accept`)
            .set("Authorization", `Bearer ${ownerAToken}`);

        await request(app)
            .patch(`/api/v1/orders/${orderA1Id}/assign-rider`)
            .set("Authorization", `Bearer ${adminToken}`)
            .send({ riderId: riderAId });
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

    it("requires authentication and validates query/path parameters", async () => {
        const unauthList = await request(app).get("/api/v1/orders");
        expect(unauthList.status).toBe(401);

        const unauthDetail = await request(app).get(`/api/v1/orders/${orderA1Id}`);
        expect(unauthDetail.status).toBe(401);

        const badStatus = await request(app)
            .get("/api/v1/orders")
            .set("Authorization", `Bearer ${customerAToken}`)
            .query({ status: "NOT_A_STATUS" });
        expect(badStatus.status).toBe(400);

        const badId = await request(app)
            .get("/api/v1/orders/not-a-uuid")
            .set("Authorization", `Bearer ${customerAToken}`);
        expect(badId.status).toBe(400);

        const missingOrder = await request(app)
            .get(`/api/v1/orders/${randomUUID()}`)
            .set("Authorization", `Bearer ${adminToken}`);
        expect(missingOrder.status).toBe(404);
    });

    it("scopes list results to each role and supports pagination and status filtering", async () => {
        // Customer A sees only their 2 orders, paginated at limit 1.
        const custPage1 = await request(app)
            .get("/api/v1/orders")
            .set("Authorization", `Bearer ${customerAToken}`)
            .query({ page: 1, limit: 1 });

        expect(custPage1.status).toBe(200);
        expect(custPage1.body.data).toHaveLength(1);
        expect(custPage1.body.data[0].itemCount).toBe(1);
        expect(custPage1.body.data[0].restaurant.id).toBe(restaurantAId);
        expect(custPage1.body.pagination).toEqual({
            page: 1,
            limit: 1,
            total: 2,
            totalPages: 2
        });

        // Customer A filtering by CONFIRMED sees only orderA1.
        const custConfirmed = await request(app)
            .get("/api/v1/orders")
            .set("Authorization", `Bearer ${customerAToken}`)
            .query({ status: OrderStatus.CONFIRMED });
        expect(custConfirmed.status).toBe(200);
        expect(custConfirmed.body.data).toHaveLength(1);
        expect(custConfirmed.body.data[0].id).toBe(orderA1Id);

        // Restaurant A owner passing Restaurant B's ID must get 0 results (never leaks B's orders).
        const restCrossFilter = await request(app)
            .get("/api/v1/orders")
            .set("Authorization", `Bearer ${ownerAToken}`)
            .query({ restaurantId: restaurantBId });
        expect(restCrossFilter.status).toBe(200);
        expect(restCrossFilter.body.data).toHaveLength(0);
        expect(restCrossFilter.body.pagination.total).toBe(0);

        // Restaurant A owner sees their 2 orders.
        const restAList = await request(app)
            .get("/api/v1/orders")
            .set("Authorization", `Bearer ${ownerAToken}`);
        expect(restAList.status).toBe(200);
        expect(restAList.body.pagination.total).toBe(2);

        // Rider A sees only orderA1; Rider B sees 0 orders.
        const riderAList = await request(app)
            .get("/api/v1/orders")
            .set("Authorization", `Bearer ${riderAToken}`);
        expect(riderAList.status).toBe(200);
        expect(riderAList.body.data).toHaveLength(1);
        expect(riderAList.body.data[0].id).toBe(orderA1Id);

        const riderBList = await request(app)
            .get("/api/v1/orders")
            .set("Authorization", `Bearer ${riderBToken}`);
        expect(riderBList.status).toBe(200);
        expect(riderBList.body.data).toHaveLength(0);

        // ADMIN can filter across restaurants.
        const adminFiltered = await request(app)
            .get("/api/v1/orders")
            .set("Authorization", `Bearer ${adminToken}`)
            .query({ restaurantId: restaurantBId });
        expect(adminFiltered.status).toBe(200);
        expect(adminFiltered.body.data).toHaveLength(1);
        expect(adminFiltered.body.data[0].id).toBe(orderB1Id);
    });

    it("enforces detail ownership (IDOR protection) and returns full items & status history", async () => {
        const allowedTokens = [customerAToken, ownerAToken, riderAToken, adminToken];
        for (const token of allowedTokens) {
            const res = await request(app)
                .get(`/api/v1/orders/${orderA1Id}`)
                .set("Authorization", `Bearer ${token}`);
            expect(res.status).toBe(200);
            expect(res.body.data.order.id).toBe(orderA1Id);
            expect(res.body.data.order.items).toHaveLength(1);
            expect(res.body.data.order.statusHistory.length).toBeGreaterThanOrEqual(2);
            expect(res.body.data.order.restaurant).toBeUndefined();
        }

        const forbiddenTokens = [customerBToken, ownerBToken, riderBToken];
        for (const token of forbiddenTokens) {
            const res = await request(app)
                .get(`/api/v1/orders/${orderA1Id}`)
                .set("Authorization", `Bearer ${token}`);
            expect(res.status).toBe(403);
            expect(res.body.code).toBe("ORDER_FORBIDDEN");
        }
    });
});
