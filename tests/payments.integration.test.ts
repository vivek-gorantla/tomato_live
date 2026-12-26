import http from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../src/app.js";
import { prisma } from "../src/config/database.js";
import { redis } from "../src/config/redis.js";
import { env } from "../src/config/env.js";
import { signAccessToken } from "../src/lib/jwt.js";
import {
    OrderStatus,
    OutboxStatus,
    PaymentStatus,
    Role,
    UserStatus,
    WebhookEventStatus
} from "../src/generated/prisma/enums.js";
import { PAYMENT_EVENTS } from "../src/modules/payments/payment.constants.js";
import { MockPaymentProvider } from "../src/modules/payments/providers/mock-payment.provider.js";
import { RESTAURANT_REDIS_KEYS } from "../src/modules/restaurants/restaurant.constants.js";

function issueToken(userId: string, role: Role): string {
    return signAccessToken({
        sub: userId,
        role,
        sid: randomUUID()
    }).token;
}

describe("Payments Module (integration & concurrency)", () => {
    const runId = randomUUID().slice(0, 8);
    const createdUserIds: string[] = [];
    const createdRestaurantIds: string[] = [];
    const mockProvider = new MockPaymentProvider({
        webhookSecret: env.PAYMENT_WEBHOOK_SECRET
    });

    let server: http.Server;
    let baseUrl = "";
    let customerToken = "";
    let otherCustomerToken = "";
    let restaurantId = "";
    let menuItemId = "";

    async function createOrder(): Promise<{ id: string; totalAmountPaise: number }> {
        const res = await request(app)
            .post("/api/v1/orders")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", `pay-int-order-${randomUUID()}`)
            .send({
                restaurantId,
                deliveryAddress: "12 MG Road Bengaluru",
                items: [{ menuItemId, quantity: 2 }]
            });
        expect(res.status).toBe(201);
        return {
            id: res.body.data.order.id as string,
            totalAmountPaise: res.body.data.order.totalAmountPaise as number
        };
    }

    beforeAll(async () => {
        await prisma.$connect();
        await redis.connect();

        server = app.listen(0);
        await new Promise<void>((resolve) => server.once("listening", resolve));
        const { port } = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${port}`;
        env.MOCK_PAYMENT_WEBHOOK_URL = `${baseUrl}/api/v1/payments/webhooks/mock`;

        const [owner, customer, otherCustomer] = await Promise.all([
            prisma.user.create({
                data: {
                    name: "Pay Owner",
                    email: `pay-owner-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.RESTAURANT,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Pay Customer",
                    email: `pay-cust-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.CUSTOMER,
                    status: UserStatus.ACTIVE
                }
            }),
            prisma.user.create({
                data: {
                    name: "Other Customer",
                    email: `pay-other-${runId}@example.com`,
                    passwordHash: "hashed",
                    role: Role.CUSTOMER,
                    status: UserStatus.ACTIVE
                }
            })
        ]);

        createdUserIds.push(owner.id, customer.id, otherCustomer.id);
        customerToken = issueToken(customer.id, Role.CUSTOMER);
        otherCustomerToken = issueToken(otherCustomer.id, Role.CUSTOMER);

        const restaurant = await prisma.restaurant.create({
            data: {
                ownerId: owner.id,
                name: `Payments Kitchen ${runId}`,
                address: "MG Road",
                isActive: true
            }
        });
        restaurantId = restaurant.id;
        createdRestaurantIds.push(restaurantId);

        const category = await prisma.menuCategory.create({
            data: { restaurantId, name: "Mains", sortOrder: 1 }
        });
        const item = await prisma.menuItem.create({
            data: {
                categoryId: category.id,
                name: "Paneer Bowl",
                pricePaise: 25000,
                stockQuantity: null,
                isAvailable: true
            }
        });
        menuItemId = item.id;
    });

    afterAll(async () => {
        if (server) {
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }
        if (createdRestaurantIds.length > 0) {
            const orders = await prisma.order.findMany({
                where: { restaurantId: { in: createdRestaurantIds } },
                select: { id: true }
            });
            const orderIds = orders.map((o) => o.id);
            if (orderIds.length > 0) {
                const payments = await prisma.payment.findMany({
                    where: { orderId: { in: orderIds } },
                    select: { id: true }
                });
                if (payments.length > 0) {
                    await prisma.paymentWebhookEvent.deleteMany({
                        where: { paymentId: { in: payments.map((p) => p.id) } }
                    });
                }
                await prisma.payment.deleteMany({
                    where: { orderId: { in: orderIds } }
                });
                await prisma.outboxEvent.deleteMany({
                    where: { aggregateId: { in: orderIds } }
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
            await prisma.idempotencyRecord.deleteMany({
                where: { customerId: { in: createdUserIds } }
            });
            await prisma.user.deleteMany({
                where: { id: { in: createdUserIds } }
            });
        }
        await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    });

    it("completes the full successful payment lifecycle using server-side amount and raw-body signed webhook", async () => {
        const order = await createOrder();
        expect(order.totalAmountPaise).toBe(50000);

        const initRes = await request(app)
            .post("/api/v1/payments/initiate")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", `pay-ok-${randomUUID()}`)
            .send({ orderId: order.id, amountPaise: 1 }); // client tampering ignored

        expect(initRes.status).toBe(201);
        const paymentId = initRes.body.data.payment.id as string;
        expect(initRes.body.data.payment.amountPaise).toBe(50000);
        expect(initRes.body.data.payment.status).toBe(PaymentStatus.PENDING);

        const simRes = await request(app)
            .post(`/api/v1/mock-payments/${paymentId}/simulate`)
            .set("Authorization", `Bearer ${customerToken}`)
            .send({ outcome: "SUCCESS" });

        expect(simRes.status).toBe(200);
        expect(simRes.body.data.deliveries[0].status).toBe(200);
        expect(simRes.body.data.deliveries[0].response.data.status).toBe("PROCESSED");

        const [dbPayment, dbOrder, outboxEvents] = await Promise.all([
            prisma.payment.findUniqueOrThrow({ where: { id: paymentId } }),
            prisma.order.findUniqueOrThrow({ where: { id: order.id } }),
            prisma.outboxEvent.findMany({
                where: {
                    aggregateId: order.id,
                    eventType: PAYMENT_EVENTS.ORDER_CONFIRMED
                }
            })
        ]);

        expect(dbPayment.status).toBe(PaymentStatus.SUCCEEDED);
        expect(dbPayment.paidAt).not.toBeNull();
        expect(dbOrder.status).toBe(OrderStatus.CONFIRMED);
        expect(outboxEvents).toHaveLength(1);
        expect(outboxEvents[0].status).toBe(OutboxStatus.PENDING);

        // Delayed failure event must not downgrade SUCCEEDED payment.
        const delayedFail = await request(app)
            .post(`/api/v1/mock-payments/${paymentId}/simulate`)
            .set("Authorization", `Bearer ${customerToken}`)
            .send({ outcome: "FAILED" });

        expect(delayedFail.status).toBe(200);
        expect(delayedFail.body.data.deliveries[0].response.data.status).toBe("IGNORED");

        const afterFailPayment = await prisma.payment.findUniqueOrThrow({
            where: { id: paymentId }
        });
        expect(afterFailPayment.status).toBe(PaymentStatus.SUCCEEDED);
    });

    it("handles failed payment followed by a successful retry attempt while preserving attempt history", async () => {
        const order = await createOrder();

        const attempt1Res = await request(app)
            .post("/api/v1/payments/initiate")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", `pay-a1-${randomUUID()}`)
            .send({ orderId: order.id });
        expect(attempt1Res.status).toBe(201);
        const attempt1Id = attempt1Res.body.data.payment.id as string;

        const failSim = await request(app)
            .post(`/api/v1/mock-payments/${attempt1Id}/simulate`)
            .set("Authorization", `Bearer ${customerToken}`)
            .send({ outcome: "FAILED", failureCode: "INSUFFICIENT_FUNDS" });
        expect(failSim.status).toBe(200);

        const orderAfterFail = await prisma.order.findUniqueOrThrow({
            where: { id: order.id }
        });
        expect(orderAfterFail.status).toBe(OrderStatus.PLACED);

        const attempt2Res = await request(app)
            .post("/api/v1/payments/initiate")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", `pay-a2-${randomUUID()}`)
            .send({ orderId: order.id });
        expect(attempt2Res.status).toBe(201);
        expect(attempt2Res.body.data.payment.attemptNumber).toBe(2);
        const attempt2Id = attempt2Res.body.data.payment.id as string;

        const okSim = await request(app)
            .post(`/api/v1/mock-payments/${attempt2Id}/simulate`)
            .set("Authorization", `Bearer ${customerToken}`)
            .send({ outcome: "SUCCESS" });
        expect(okSim.status).toBe(200);

        const payments = await prisma.payment.findMany({
            where: { orderId: order.id },
            orderBy: { attemptNumber: "asc" }
        });
        expect(payments).toHaveLength(2);
        expect(payments[0].status).toBe(PaymentStatus.FAILED);
        expect(payments[1].status).toBe(PaymentStatus.SUCCEEDED);
    });

    it("rejects unauthorized initiation, wrong owner, invalid signatures, and whitespace-tampered raw body", async () => {
        const order = await createOrder();

        const noAuth = await request(app)
            .post("/api/v1/payments/initiate")
            .set("Idempotency-Key", `pay-noauth-${randomUUID()}`)
            .send({ orderId: order.id });
        expect(noAuth.status).toBe(401);

        const wrongOwner = await request(app)
            .post("/api/v1/payments/initiate")
            .set("Authorization", `Bearer ${otherCustomerToken}`)
            .set("Idempotency-Key", `pay-wrong-${randomUUID()}`)
            .send({ orderId: order.id });
        expect(wrongOwner.status).toBe(403);

        const validInit = await request(app)
            .post("/api/v1/payments/initiate")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", `pay-raw-${randomUUID()}`)
            .send({ orderId: order.id });
        expect(validInit.status).toBe(201);
        const payment = validInit.body.data.payment;

        const event = mockProvider.createMockPaymentEvent({
            paymentId: payment.id,
            orderId: order.id,
            providerReference: payment.providerReference,
            amountPaise: payment.amountPaise,
            currency: payment.currency,
            outcome: "SUCCESS"
        });

        // Re-formatted JSON with identical semantic content MUST fail raw-body HMAC verification.
        const prettyBody = JSON.stringify(event.payload, null, 2);
        const tamperedRes = await request(app)
            .post("/api/v1/payments/webhooks/mock")
            .set("Content-Type", "application/json")
            .set("x-payment-signature", event.signature)
            .set("x-payment-event-id", event.eventId)
            .send(prettyBody);
        expect(tamperedRes.status).toBe(401);
    });

    it("handles concurrent duplicate initiations and concurrent duplicate/conflicting webhooks safely", async () => {
        const order = await createOrder();
        const sharedKey = `pay-conc-${randomUUID()}`;

        const [initA, initB] = await Promise.all([
            request(app)
                .post("/api/v1/payments/initiate")
                .set("Authorization", `Bearer ${customerToken}`)
                .set("Idempotency-Key", sharedKey)
                .send({ orderId: order.id }),
            request(app)
                .post("/api/v1/payments/initiate")
                .set("Authorization", `Bearer ${customerToken}`)
                .set("Idempotency-Key", sharedKey)
                .send({ orderId: order.id })
        ]);

        expect([200, 201]).toContain(initA.status);
        expect([200, 201]).toContain(initB.status);
        expect(initA.body.data.payment.id).toBe(initB.body.data.payment.id);

        const payment = initA.body.data.payment;

        // Fire two IDENTICAL webhooks simultaneously.
        const dupEvent = mockProvider.createMockPaymentEvent({
            paymentId: payment.id,
            orderId: order.id,
            providerReference: payment.providerReference,
            amountPaise: payment.amountPaise,
            currency: payment.currency,
            outcome: "SUCCESS"
        });

        const [wh1, wh2] = await Promise.all([
            request(app)
                .post("/api/v1/payments/webhooks/mock")
                .set("Content-Type", "application/json")
                .set("x-payment-signature", dupEvent.signature)
                .set("x-payment-event-id", dupEvent.eventId)
                .send(dupEvent.rawBody.toString("utf8")),
            request(app)
                .post("/api/v1/payments/webhooks/mock")
                .set("Content-Type", "application/json")
                .set("x-payment-signature", dupEvent.signature)
                .set("x-payment-event-id", dupEvent.eventId)
                .send(dupEvent.rawBody.toString("utf8"))
        ]);

        expect(wh1.status).toBe(200);
        expect(wh2.status).toBe(200);
        const statuses = [wh1.body.data.status, wh2.body.data.status].sort();
        expect(statuses).toEqual(["DUPLICATE", "PROCESSED"]);

        const outboxEvents = await prisma.outboxEvent.findMany({
            where: { aggregateId: order.id, eventType: PAYMENT_EVENTS.ORDER_CONFIRMED }
        });
        expect(outboxEvents).toHaveLength(1);

        const storedEvents = await prisma.paymentWebhookEvent.findMany({
            where: { providerEventId: dupEvent.eventId }
        });
        expect(storedEvents).toHaveLength(1);
        expect(storedEvents[0].status).toBe(WebhookEventStatus.PROCESSED);

        // Concurrent conflicting events (SUCCESS + FAILED) on a fresh order.
        const order2 = await createOrder();
        const init2 = await request(app)
            .post("/api/v1/payments/initiate")
            .set("Authorization", `Bearer ${customerToken}`)
            .set("Idempotency-Key", `pay-race-${randomUUID()}`)
            .send({ orderId: order2.id });
        const payment2 = init2.body.data.payment;

        const successEvt = mockProvider.createMockPaymentEvent({
            paymentId: payment2.id,
            orderId: order2.id,
            providerReference: payment2.providerReference,
            amountPaise: payment2.amountPaise,
            currency: payment2.currency,
            outcome: "SUCCESS"
        });
        const failEvt = mockProvider.createMockPaymentEvent({
            paymentId: payment2.id,
            orderId: order2.id,
            providerReference: payment2.providerReference,
            amountPaise: payment2.amountPaise,
            currency: payment2.currency,
            outcome: "FAILED"
        });

        await Promise.all([
            request(app)
                .post("/api/v1/payments/webhooks/mock")
                .set("Content-Type", "application/json")
                .set("x-payment-signature", successEvt.signature)
                .set("x-payment-event-id", successEvt.eventId)
                .send(successEvt.rawBody.toString("utf8")),
            request(app)
                .post("/api/v1/payments/webhooks/mock")
                .set("Content-Type", "application/json")
                .set("x-payment-signature", failEvt.signature)
                .set("x-payment-event-id", failEvt.eventId)
                .send(failEvt.rawBody.toString("utf8"))
        ]);

        const [finalPay2, finalOrder2, outbox2] = await Promise.all([
            prisma.payment.findUniqueOrThrow({ where: { id: payment2.id } }),
            prisma.order.findUniqueOrThrow({ where: { id: order2.id } }),
            prisma.outboxEvent.findMany({
                where: { aggregateId: order2.id, eventType: PAYMENT_EVENTS.ORDER_CONFIRMED }
            })
        ]);

        if (finalPay2.status === PaymentStatus.SUCCEEDED) {
            expect(finalOrder2.status).toBe(OrderStatus.CONFIRMED);
            expect(outbox2).toHaveLength(1);
        } else {
            expect(finalPay2.status).toBe(PaymentStatus.FAILED);
            expect(finalOrder2.status).toBe(OrderStatus.PLACED);
            expect(outbox2).toHaveLength(0);
        }
    });
});
