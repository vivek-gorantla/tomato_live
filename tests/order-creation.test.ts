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

describe("Order Creation, Price Snapshots, Idempotency & Concurrency", () => {
    const runId = randomUUID().slice(0, 8);
    const createdUserIds: string[] = [];
    const createdRestaurantIds: string[] = [];

    let ownerToken = "";
    let ownerId = "";
    let customerId = "";
    let customerToken = "";
    let otherCustomerTokens: string[] = [];

    let restaurantId = "";
    let otherRestaurantId = "";
    let inactiveRestaurantId = "";

    let burgerItemId = "";
    let friesItemId = "";
    let unavailableItemId = "";
    let lastItemId = "";
    let otherRestaurantItemId = "";

    beforeAll(async () => {
        await prisma.$connect();
        await redis.connect();

        const [owner, customer] = await Promise.all([
            prisma.user.create({
                data: {
                    name: "Order Test Owner",
                    email: `ord-owner-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RESTAURANT,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Primary Customer",
                    email: `ord-cust-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.CUSTOMER,
                    status: UserStatus.ACTIVE
                }
            })
        ]);

        ownerId = owner.id;
        customerId = customer.id;
        ownerToken = issueToken(ownerId, Role.RESTAURANT);
        customerToken = issueToken(customerId, Role.CUSTOMER);
        createdUserIds.push(ownerId, customerId);

        // Create 10 extra customers for the concurrent last-item race test.
        const extraCustomers = await Promise.all(
            Array.from({ length: 10 }, (_, idx) =>
                prisma.user.create({
                    data: {
                        name: `Race Customer ${idx}`,
                        email: `ord-race-${runId}-${idx}@example.com`,
                        passwordHash: "hashed",
                        role: Role.CUSTOMER,
                        status: UserStatus.ACTIVE
                    }
                })
            )
        );
        for (const u of extraCustomers) {
            createdUserIds.push(u.id);
            otherCustomerTokens.push(issueToken(u.id, Role.CUSTOMER));
        }

        const [activeRest, otherRest, inactiveRest] = await Promise.all([
            prisma.restaurant.create({
                data: {
                    ownerId,
                    name: `Tomato Kitchen ${runId}`,
                    address: "10 Church Street",
                    isActive: true
                }
            }),
            prisma.restaurant.create({
                data: {
                    ownerId,
                    name: `Other Kitchen ${runId}`,
                    address: "20 Brigade Road",
                    isActive: true
                }
            }),
            prisma.restaurant.create({
                data: {
                    ownerId,
                    name: `Closed Kitchen ${runId}`,
                    address: "30 Lavelle Road",
                    isActive: false
                }
            })
        ]);

        restaurantId = activeRest.id;
        otherRestaurantId = otherRest.id;
        inactiveRestaurantId = inactiveRest.id;
        createdRestaurantIds.push(restaurantId, otherRestaurantId, inactiveRestaurantId);

        const [catA, catB] = await Promise.all([
            prisma.menuCategory.create({
                data: { restaurantId, name: "Mains", sortOrder: 1 }
            }),
            prisma.menuCategory.create({
                data: { restaurantId: otherRestaurantId, name: "Sides", sortOrder: 1 }
            })
        ]);

        const [burger, fries, unavailable, lastItem, otherItem] = await Promise.all([
            prisma.menuItem.create({
                data: {
                    categoryId: catA.id,
                    name: "Classic Burger",
                    pricePaise: 15000,
                    stockQuantity: 20,
                    isAvailable: true
                }
            }),
            prisma.menuItem.create({
                data: {
                    categoryId: catA.id,
                    name: "Masala Fries",
                    pricePaise: 8000,
                    stockQuantity: null, // unlimited
                    isAvailable: true
                }
            }),
            prisma.menuItem.create({
                data: {
                    categoryId: catA.id,
                    name: "Sold Out Shake",
                    pricePaise: 12000,
                    stockQuantity: 5,
                    isAvailable: false
                }
            }),
            prisma.menuItem.create({
                data: {
                    categoryId: catA.id,
                    name: "Limited Special",
                    pricePaise: 25000,
                    stockQuantity: 1,
                    isAvailable: true
                }
            }),
            prisma.menuItem.create({
                data: {
                    categoryId: catB.id,
                    name: "Garlic Bread",
                    pricePaise: 9000,
                    stockQuantity: 10,
                    isAvailable: true
                }
            })
        ]);

        burgerItemId = burger.id;
        friesItemId = fries.id;
        unavailableItemId = unavailable.id;
        lastItemId = lastItem.id;
        otherRestaurantItemId = otherItem.id;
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

    it("requires CUSTOMER auth and a valid Idempotency-Key header", async () => {
        const unauth = await request(app).post("/api/v1/orders").send({});
        expect(unauth.status).toBe(401);

        const wrongRole = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${ownerToken}`)
            .set("Idempotency-Key", `key-${runId}-role`)
            .send({
                restaurantId,
                items: [{ menuItemId: burgerItemId, quantity: 1 }],
                deliveryAddress: "12 Residency Road"
            });
        expect(wrongRole.status).toBe(403);

        const missingKey = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerToken}`)
            .send({
                restaurantId,
                items: [{ menuItemId: burgerItemId, quantity: 1 }],
                deliveryAddress: "12 Residency Road"
            });
        expect(missingKey.status).toBe(400);
        expect(missingKey.body.code).toBe("IDEMPOTENCY_KEY_REQUIRED");

        const badKey = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", "bad key with spaces")
            .send({
                restaurantId,
                items: [{ menuItemId: burgerItemId, quantity: 1 }],
                deliveryAddress: "12 Residency Road"
            });
        expect(badKey.status).toBe(400);
        expect(badKey.body.code).toBe("INVALID_IDEMPOTENCY_KEY");
    });

    it("creates order atomically, merges duplicate items, ignores spoofed prices, and snapshots prices", async () => {
        const key = `ord-happy-${runId}`;
        const res = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", key)
            .send({
                restaurantId,
                deliveryAddress: "45 Koramangala 4th Block",
                notes: "No onions",
                // Duplicate burgerItemId (1 + 2 = 3) + unlimited fries (2)
                items: [
                    { menuItemId: burgerItemId, quantity: 1, unitPricePaise: 1 },
                    { menuItemId: friesItemId, quantity: 2, pricePaise: 1 },
                    { menuItemId: burgerItemId, quantity: 2 }
                ],
                totalAmountPaise: 1,
                status: OrderStatus.DELIVERED
            });

        expect(res.status).toBe(201);
        expect(res.headers["idempotency-replayed"]).toBeUndefined();

        const order = res.body.data.order;
        expect(order.status).toBe(OrderStatus.PLACED);
        // 3 * 15000 + 2 * 8000 = 45000 + 16000 = 61000
        expect(order.totalAmountPaise).toBe(61000);
        expect(order.items).toHaveLength(2);
        expect(order.statusHistory).toHaveLength(1);
        expect(order.statusHistory[0].previousStatus).toBeNull();
        expect(order.statusHistory[0].newStatus).toBe(OrderStatus.PLACED);

        // Stock decremented for finite item (20 - 3 = 17), unlimited stays null.
        const [updatedBurger, updatedFries] = await Promise.all([
            prisma.menuItem.findUniqueOrThrow({ where: { id: burgerItemId } }),
            prisma.menuItem.findUniqueOrThrow({ where: { id: friesItemId } })
        ]);
        expect(updatedBurger.stockQuantity).toBe(17);
        expect(updatedFries.stockQuantity).toBeNull();

        // Sequential replay with reordered items produces the same canonical hash and replays cleanly.
        const replayRes = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", key)
            .send({
                restaurantId,
                deliveryAddress: "45 Koramangala 4th Block",
                notes: "No onions",
                items: [
                    { menuItemId: friesItemId, quantity: 2 },
                    { menuItemId: burgerItemId, quantity: 3 }
                ]
            });

        expect(replayRes.status).toBe(201);
        expect(replayRes.headers["idempotency-replayed"]).toBe("true");
        expect(replayRes.body.data.order.id).toBe(order.id);

        // Reusing the same key with a different payload must return 409.
        const conflictRes = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", key)
            .send({
                restaurantId,
                deliveryAddress: "99 Different Street",
                items: [{ menuItemId: burgerItemId, quantity: 1 }]
            });
        expect(conflictRes.status).toBe(409);
        expect(conflictRes.body.code).toBe("IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD");

        // Price snapshot immutability: raising burger price to 18000 must not alter past order.
        await prisma.menuItem.update({
            where: { id: burgerItemId },
            data: { pricePaise: 18000 }
        });

        const storedOrder = await prisma.order.findUniqueOrThrow({
            where: { id: order.id },
            include: { items: true }
        });
        const storedBurgerItem = storedOrder.items.find((i) => i.menuItemId === burgerItemId)!;
        expect(storedBurgerItem.unitPricePaise).toBe(15000);
        expect(storedBurgerItem.subtotalPaise).toBe(45000);
        expect(storedOrder.totalAmountPaise).toBe(61000);
    });

    it("rejects inactive restaurant, unavailable item, and cross-restaurant items", async () => {
        const inactiveRes = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", `ord-inactive-${runId}`)
            .send({
                restaurantId: inactiveRestaurantId,
                deliveryAddress: "12 MG Road",
                items: [{ menuItemId: burgerItemId, quantity: 1 }]
            });
        expect(inactiveRes.status).toBe(409);
        expect(inactiveRes.body.code).toBe("RESTAURANT_INACTIVE");

        const unavailableRes = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", `ord-unavail-${runId}`)
            .send({
                restaurantId,
                deliveryAddress: "12 MG Road",
                items: [{ menuItemId: unavailableItemId, quantity: 1 }]
            });
        expect(unavailableRes.status).toBe(409);
        expect(unavailableRes.body.code).toBe("MENU_ITEM_UNAVAILABLE");

        const crossRes = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", `ord-cross-${runId}`)
            .send({
                restaurantId,
                deliveryAddress: "12 MG Road",
                items: [{ menuItemId: otherRestaurantItemId, quantity: 1 }]
            });
        expect(crossRes.status).toBe(404);
        expect(crossRes.body.code).toBe("MENU_ITEM_NOT_FOUND");
    });

    it("handles concurrent double-submit with the same Idempotency-Key without creating duplicates", async () => {
        const key = `ord-conc-idem-${runId}`;
        const beforeStock = (
            await prisma.menuItem.findUniqueOrThrow({ where: { id: burgerItemId } })
        ).stockQuantity!;

        const payload = {
            restaurantId,
            deliveryAddress: "77 Indiranagar",
            items: [{ menuItemId: burgerItemId, quantity: 2 }]
        };

        const responses = await Promise.all(
            Array.from({ length: 5 }, () =>
                request(app)
                    .post("/api/v1/orders")
                    .set("Authorization", `Bearer ${customerToken}`)
                    .set("Idempotency-Key", key)
                    .send(payload)
            )
        );

        expect(responses.every((r) => r.status === 201)).toBe(true);
        const orderIds = new Set(responses.map((r) => r.body.data.order.id));
        expect(orderIds.size).toBe(1);

        const afterStock = (
            await prisma.menuItem.findUniqueOrThrow({ where: { id: burgerItemId } })
        ).stockQuantity!;
        expect(afterStock).toBe(beforeStock - 2);
    });

    it("does not poison Idempotency-Key when a transaction rolls back", async () => {
        const key = `ord-retry-rollback-${runId}`;
        const tempItem = await prisma.menuItem.create({
            data: {
                categoryId: (
                    await prisma.menuCategory.findFirstOrThrow({ where: { restaurantId } })
                ).id,
                name: "Retry Rollback Dish",
                pricePaise: 10000,
                stockQuantity: 0,
                isAvailable: true
            }
        });

        const failRes = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", key)
            .send({
                restaurantId,
                deliveryAddress: "88 HSR Layout",
                items: [{ menuItemId: tempItem.id, quantity: 1 }]
            });
        expect(failRes.status).toBe(409);
        expect(failRes.body.code).toBe("INSUFFICIENT_STOCK");

        // Restock and retry with the exact same Idempotency-Key.
        await prisma.menuItem.update({
            where: { id: tempItem.id },
            data: { stockQuantity: 3 }
        });

        const successRes = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", key)
            .send({
                restaurantId,
                deliveryAddress: "88 HSR Layout",
                items: [{ menuItemId: tempItem.id, quantity: 1 }]
            });
        expect(successRes.status).toBe(201);
        expect(successRes.headers["idempotency-replayed"]).toBeUndefined();
    });

    it("prevents overselling under 10 concurrent orders for the last available item", async () => {
        const responses = await Promise.all(
            otherCustomerTokens.map((token, idx) =>
                request(app)
                    .post("/api/v1/orders")
                    .set("Authorization", `Bearer ${token}`)
                    .set("Idempotency-Key", `ord-last-item-${runId}-${idx}`)
                    .send({
                        restaurantId,
                        deliveryAddress: `Race Address ${idx}`,
                        items: [{ menuItemId: lastItemId, quantity: 1 }]
                    })
            )
        );

        const successes = responses.filter((r) => r.status === 201);
        const stockFailures = responses.filter(
            (r) => r.status === 409 && r.body.code === "INSUFFICIENT_STOCK"
        );

        expect(successes).toHaveLength(1);
        expect(stockFailures).toHaveLength(9);

        const finalItem = await prisma.menuItem.findUniqueOrThrow({
            where: { id: lastItemId }
        });
        expect(finalItem.stockQuantity).toBe(0);
    });

    it("avoids deadlocks when concurrent orders request the same items in opposite order", async () => {
        const [res1, res2] = await Promise.all([
            request(app)
                .post("/api/v1/orders")
                .set("Authorization", `Bearer ${otherCustomerTokens[0]}`)
                .set("Idempotency-Key", `ord-deadlock-a-${runId}`)
                .send({
                    restaurantId,
                    deliveryAddress: "Deadlock Test A",
                    items: [
                        { menuItemId: burgerItemId, quantity: 1 },
                        { menuItemId: friesItemId, quantity: 1 }
                    ]
                }),
            request(app)
                .post("/api/v1/orders")
                .set("Authorization", `Bearer ${otherCustomerTokens[1]}`)
                .set("Idempotency-Key", `ord-deadlock-b-${runId}`)
                .send({
                    restaurantId,
                    deliveryAddress: "Deadlock Test B",
                    items: [
                        { menuItemId: friesItemId, quantity: 1 },
                        { menuItemId: burgerItemId, quantity: 1 }
                    ]
                })
        ]);

        expect(res1.status).toBe(201);
        expect(res2.status).toBe(201);
    });
});
