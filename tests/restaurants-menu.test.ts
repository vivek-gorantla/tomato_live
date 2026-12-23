import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../src/app.js";
import { prisma } from "../src/config/database.js";
import { redis } from "../src/config/redis.js";
import { signAccessToken } from "../src/lib/jwt.js";
import { Role, UserStatus } from "../src/generated/prisma/enums.js";
import { RESTAURANT_REDIS_KEYS } from "../src/modules/restaurants/restaurant.constants.js";

function issueToken(userId: string, role: Role): string {
    return signAccessToken({
        sub: userId,
        role,
        sid: randomUUID()
    }).token;
}

describe("Restaurants & Menu Integration", () => {
    const runId = randomUUID().slice(0, 8);
    const createdRestaurantIds: string[] = [];
    const createdUserIds: string[] = [];

    let ownerAToken = "";
    let ownerAId = "";
    let ownerBToken = "";
    let ownerBId = "";
    let customerToken = "";
    let customerId = "";
    let adminToken = "";
    let adminId = "";

    let restaurantAId = "";
    let restaurantBId = "";
    let categoryAId = "";
    let categoryBId = "";
    let burgerItemId = "";

    beforeAll(async () => {
        await prisma.$connect();
        await redis.connect();

        const [ownerA, ownerB, customer, admin] = await Promise.all([
            prisma.user.create({
                data: {
                    name: "Owner A",
                    email: `rest-owner-a-${runId}@example.com`,
                    passwordHash: "hashed-password",
                    role: Role.RESTAURANT,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Owner B",
                    email: `rest-owner-b-${runId}@example.com`,
                    passwordHash: "hashed-password",
                    role: Role.RESTAURANT,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Customer",
                    email: `rest-customer-${runId}@example.com`,
                    passwordHash: "hashed-password",
                    role: Role.CUSTOMER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Admin",
                    email: `rest-admin-${runId}@example.com`,
                    passwordHash: "hashed-password",
                    role: Role.ADMIN,
                    status: UserStatus.ACTIVE
                }
            })
        ]);

        ownerAId = ownerA.id;
        ownerBId = ownerB.id;
        customerId = customer.id;
        adminId = admin.id;
        createdUserIds.push(ownerAId, ownerBId, customerId, adminId);

        ownerAToken = issueToken(ownerAId, Role.RESTAURANT);
        ownerBToken = issueToken(ownerBId, Role.RESTAURANT);
        customerToken = issueToken(customerId, Role.CUSTOMER);
        adminToken = issueToken(adminId, Role.ADMIN);
    });

    afterAll(async () => {
        if (createdRestaurantIds.length > 0) {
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

    it("rejects unauthenticated and CUSTOMER restaurant creation", async () => {
        const unauthRes = await request(app).post("/api/v1/restaurants").send({
            name: "Ghost Kitchen",
            address: "123 Market Road"
        });
        expect(unauthRes.status).toBe(401);

        const customerRes = await request(app)
            .post("/api/v1/restaurants")
            .set("Authorization", `Bearer ${customerToken}`)
            .send({
                name: "Customer Diner",
                address: "123 Market Road"
            });
        expect(customerRes.status).toBe(403);
    });

    it("allows RESTAURANT owner to create a restaurant and ignores spoofed ownerId", async () => {
        const res = await request(app)
            .post("/api/v1/restaurants")
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({
                name: `Tomato Grill ${runId}`,
                description: "Wood-fired classics",
                address: "42 MG Road, Bengaluru",
                ownerId: ownerBId
            });

        expect(res.status).toBe(201);
        expect(res.body.success).toBe(true);
        expect(res.body.data.restaurant.ownerId).toBe(ownerAId);
        expect(res.body.data.restaurant.isActive).toBe(true);

        restaurantAId = res.body.data.restaurant.id;
        createdRestaurantIds.push(restaurantAId);
    });

    it("allows ADMIN to create a restaurant for a RESTAURANT owner and rejects CUSTOMER owner", async () => {
        const badOwnerRes = await request(app)
            .post("/api/v1/restaurants")
            .set("Authorization", `Bearer ${adminToken}`)
            .send({
                name: "Invalid Owner Spot",
                address: "100 Residency Road",
                ownerId: customerId
            });
        expect(badOwnerRes.status).toBe(400);
        expect(badOwnerRes.body.code).toBe("INVALID_OWNER");

        const res = await request(app)
            .post("/api/v1/restaurants")
            .set("Authorization", `Bearer ${adminToken}`)
            .send({
                name: `Spice Hub ${runId}`,
                address: "88 Indiranagar 100ft Rd",
                ownerId: ownerBId
            });

        expect(res.status).toBe(201);
        expect(res.body.data.restaurant.ownerId).toBe(ownerBId);

        restaurantBId = res.body.data.restaurant.id;
        createdRestaurantIds.push(restaurantBId);
    });

    it("enforces restaurant ownership on updates", async () => {
        const crossUpdate = await request(app)
            .patch(`/api/v1/restaurants/${restaurantBId}`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({ name: "Hijacked Name" });

        expect(crossUpdate.status).toBe(403);
        expect(crossUpdate.body.code).toBe("RESTAURANT_FORBIDDEN");
    });

    it("creates menu categories, rejects duplicates, and validates cross-restaurant access", async () => {
        const catARes = await request(app)
            .post(`/api/v1/restaurants/${restaurantAId}/menu/categories`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({ name: "Burgers", sortOrder: 1 });

        expect(catARes.status).toBe(201);
        categoryAId = catARes.body.data.category.id;

        const dupRes = await request(app)
            .post(`/api/v1/restaurants/${restaurantAId}/menu/categories`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({ name: "Burgers", sortOrder: 2 });

        expect(dupRes.status).toBe(409);
        expect(dupRes.body.code).toBe("CATEGORY_ALREADY_EXISTS");

        const catBRes = await request(app)
            .post(`/api/v1/restaurants/${restaurantBId}/menu/categories`)
            .set("Authorization", `Bearer ${ownerBToken}`)
            .send({ name: "Curries", sortOrder: 1 });

        expect(catBRes.status).toBe(201);
        categoryBId = catBRes.body.data.category.id;

        // Owner A cannot add an item to Owner B's category under Restaurant A's URL.
        const crossCatItem = await request(app)
            .post(`/api/v1/restaurants/${restaurantAId}/menu/items`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({
                categoryId: categoryBId,
                name: "Sneaky Item",
                pricePaise: 10000
            });
        expect(crossCatItem.status).toBe(404);
    });

    it("validates integer paise pricing and nullable stock quantities when creating menu items", async () => {
        const negativePrice = await request(app)
            .post(`/api/v1/restaurants/${restaurantAId}/menu/items`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({
                categoryId: categoryAId,
                name: "Bad Price Burger",
                pricePaise: -500
            });
        expect(negativePrice.status).toBe(400);

        const floatPrice = await request(app)
            .post(`/api/v1/restaurants/${restaurantAId}/menu/items`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({
                categoryId: categoryAId,
                name: "Float Price Burger",
                pricePaise: 150.5
            });
        expect(floatPrice.status).toBe(400);

        const burgerRes = await request(app)
            .post(`/api/v1/restaurants/${restaurantAId}/menu/items`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({
                categoryId: categoryAId,
                name: "Classic Smash Burger",
                description: "Double patty with cheese",
                pricePaise: 15000,
                stockQuantity: 10
            });
        expect(burgerRes.status).toBe(201);
        expect(burgerRes.body.data.item.pricePaise).toBe(15000);
        expect(burgerRes.body.data.item.stockQuantity).toBe(10);
        burgerItemId = burgerRes.body.data.item.id;

        const friesRes = await request(app)
            .post(`/api/v1/restaurants/${restaurantAId}/menu/items`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({
                categoryId: categoryAId,
                name: "Peri Peri Fries",
                pricePaise: 9900,
                stockQuantity: null
            });
        expect(friesRes.status).toBe(201);
        expect(friesRes.body.data.item.stockQuantity).toBeNull();
    });

    it("caches public menu in Redis and invalidates cache on updates", async () => {
        const cacheKey = RESTAURANT_REDIS_KEYS.restaurantMenu(restaurantAId);
        await redis.del(cacheKey);

        const firstRes = await request(app).get(`/api/v1/restaurants/${restaurantAId}/menu`);
        expect(firstRes.status).toBe(200);
        expect(firstRes.body.data.categories).toHaveLength(1);
        expect(firstRes.body.data.categories[0].items).toHaveLength(2);

        const cachedValue = await redis.get(cacheKey);
        expect(cachedValue).not.toBeNull();

        // Update price and verify Redis cache is invalidated and fresh price is returned.
        const updateRes = await request(app)
            .patch(`/api/v1/restaurants/${restaurantAId}/menu/items/${burgerItemId}`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({ pricePaise: 18000 });
        expect(updateRes.status).toBe(200);
        expect(await redis.get(cacheKey)).toBeNull();

        const afterUpdateRes = await request(app).get(
            `/api/v1/restaurants/${restaurantAId}/menu`
        );
        expect(afterUpdateRes.status).toBe(200);
        const burger = afterUpdateRes.body.data.categories[0].items.find(
            (i: { id: string }) => i.id === burgerItemId
        );
        expect(burger.pricePaise).toBe(18000);

        // Unavailable items are hidden from public menu.
        await request(app)
            .patch(`/api/v1/restaurants/${restaurantAId}/menu/items/${burgerItemId}`)
            .set("Authorization", `Bearer ${ownerAToken}`)
            .send({ isAvailable: false });

        const filteredRes = await request(app).get(
            `/api/v1/restaurants/${restaurantAId}/menu`
        );
        expect(filteredRes.body.data.categories[0].items).toHaveLength(1);
    });

    it("lists active restaurants with search/pagination and hides inactive menus", async () => {
        await request(app)
            .patch(`/api/v1/restaurants/${restaurantBId}`)
            .set("Authorization", `Bearer ${ownerBToken}`)
            .send({ isActive: false });

        const listRes = await request(app)
            .get("/api/v1/restaurants")
            .query({ search: runId, page: 1, limit: 10 });

        expect(listRes.status).toBe(200);
        expect(listRes.body.data).toHaveLength(1);
        expect(listRes.body.data[0].id).toBe(restaurantAId);
        expect(listRes.body.pagination.total).toBe(1);

        const inactiveMenuRes = await request(app).get(
            `/api/v1/restaurants/${restaurantBId}/menu`
        );
        expect(inactiveMenuRes.status).toBe(404);
        expect(inactiveMenuRes.body.code).toBe("RESTAURANT_INACTIVE");
    });

    it("rejects malformed UUID params with 400", async () => {
        const res = await request(app).get("/api/v1/restaurants/not-a-uuid");
        expect(res.status).toBe(400);
        expect(res.body.code).toBe("VALIDATION_ERROR");
    });
});
