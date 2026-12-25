import { jest } from "@jest/globals";
import request from "supertest";
import {
    DelayClassificationSource,
    DelayReason,
    OrderStatus,
    Role
} from "../src/generated/prisma/enums.js";
import { signAccessToken } from "../src/lib/jwt.js";

const mockOrderFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOrderFindFirst = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOutboxFindMany = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockDelayUpsert = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockDelayFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockDelayFindMany = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockDelayCount = jest.fn<(...args: unknown[]) => Promise<number>>();
const mockRedisMget = jest.fn<(...args: unknown[]) => Promise<Array<string | null>>>();
const mockLlmComplete = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockLlmIsConfigured = jest.fn<() => boolean>();

jest.unstable_mockModule("../src/config/database.js", () => ({
    prisma: {
        order: {
            findUnique: mockOrderFindUnique,
            findFirst: mockOrderFindFirst
        },
        outboxEvent: {
            findMany: mockOutboxFindMany
        },
        orderDelayAnalysis: {
            upsert: mockDelayUpsert,
            findUnique: mockDelayFindUnique,
            findMany: mockDelayFindMany,
            count: mockDelayCount
        }
    }
}));

jest.unstable_mockModule("../src/config/redis.js", () => ({
    redis: {
        mget: mockRedisMget,
        hgetall: jest.fn(async () => ({})),
        get: jest.fn(async () => null),
        set: jest.fn(async () => "OK")
    }
}));

jest.unstable_mockModule("../src/modules/support/ai/azure-openai.provider.js", () => ({
    defaultAzureOpenAiProvider: {
        name: "azure-openai-mock",
        modelDeployment: "gpt-4o-mini-test",
        isConfigured: mockLlmIsConfigured,
        complete: mockLlmComplete
    },
    AzureOpenAIProvider: class {},
    normalizeAzureBaseUrl: (url: string) => url
}));

jest.unstable_mockModule("../src/config/logger.js", () => ({
    logger: {
        level: "silent",
        levels: {
            values: { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60 },
            labels: { 10: "trace", 20: "debug", 30: "info", 40: "warn", 50: "error", 60: "fatal" }
        },
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
        debug: jest.fn(),
        fatal: jest.fn(),
        child: function () {
            return this;
        }
    }
}));

const { default: app } = await import("../src/app.js");

function makeToken(userId: string, role: Role): string {
    return signAccessToken({
        sub: userId,
        role,
        sid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        jti: `jti-${userId}`
    }).token;
}

describe("support & delay intelligence HTTP integration", () => {
    const customerId = "11111111-1111-4111-8111-111111111111";
    const otherCustomerId = "99999999-9999-4999-8999-999999999999";
    const adminId = "aaaaaaaa-0000-4000-8000-000000000001";
    const riderId = "bbbbbbbb-0000-4000-8000-000000000001";
    const orderId = "22222222-2222-4222-8222-222222222222";

    beforeEach(() => {
        jest.clearAllMocks();
        mockRedisMget.mockResolvedValue([null, null]);
        mockLlmIsConfigured.mockReturnValue(true);
    });

    it("requires authentication on POST /api/v1/support/ask", async () => {
        const res = await request(app)
            .post("/api/v1/support/ask")
            .send({ question: "Where is my order?" });
        expect(res.status).toBe(401);
    });

    it("forbids non-customer roles on POST /api/v1/support/ask", async () => {
        const res = await request(app)
            .post("/api/v1/support/ask")
            .set("Authorization", `Bearer ${makeToken(riderId, Role.RIDER)}`)
            .send({ question: "Where is my order?" });
        expect(res.status).toBe(403);
    });

    it("validates question length and orderId UUID", async () => {
        const token = makeToken(customerId, Role.CUSTOMER);
        const shortRes = await request(app)
            .post("/api/v1/support/ask")
            .set("Authorization", `Bearer ${token}`)
            .send({ question: "hi" });
        expect(shortRes.status).toBe(400);

        const badUuidRes = await request(app)
            .post("/api/v1/support/ask")
            .set("Authorization", `Bearer ${token}`)
            .send({ question: "Where is my order?", orderId: "not-a-uuid" });
        expect(badUuidRes.status).toBe(400);
    });

    it("blocks cross-customer order access before calling the LLM", async () => {
        mockOrderFindUnique.mockResolvedValue({
            id: orderId,
            customerId: otherCustomerId
        });

        const res = await request(app)
            .post("/api/v1/support/ask")
            .set("Authorization", `Bearer ${makeToken(customerId, Role.CUSTOMER)}`)
            .send({ question: "Where is my order?", orderId });

        expect(res.status).toBe(403);
        expect(mockLlmComplete).not.toHaveBeenCalled();
    });

    it("auto-selects active order and returns grounded answer with backend sources", async () => {
        mockOrderFindFirst
            .mockResolvedValueOnce({ id: orderId }) // resolve active order
            .mockResolvedValueOnce({
                // get_order_details tool
                id: orderId,
                status: OrderStatus.PREPARING,
                totalAmountPaise: 25000,
                rejectionReason: null,
                cancellationReason: null,
                createdAt: new Date("2026-12-25T10:00:00.000Z"),
                updatedAt: new Date("2026-12-25T10:02:00.000Z"),
                restaurant: { name: "Spice Route" },
                items: [{ itemName: "Dosa", quantity: 1 }]
            });

        mockLlmComplete
            .mockResolvedValueOnce({
                content: null,
                toolCalls: [{ id: "tc1", name: "get_order_details", arguments: "{}" }],
                finishReason: "tool_calls",
                model: "gpt-4o-mini-test",
                usage: { promptTokens: 50, completionTokens: 10, totalTokens: 60 }
            })
            .mockResolvedValueOnce({
                content: "Your order from Spice Route is currently being prepared.",
                toolCalls: [],
                finishReason: "stop",
                model: "gpt-4o-mini-test",
                usage: { promptTokens: 80, completionTokens: 12, totalTokens: 92 }
            });

        const res = await request(app)
            .post("/api/v1/support/ask")
            .set("Authorization", `Bearer ${makeToken(customerId, Role.CUSTOMER)}`)
            .send({ question: "Where is my order?" });

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            success: true,
            data: {
                answer: "Your order from Spice Route is currently being prepared.",
                orderId,
                sources: ["order_status"],
                grounded: true
            }
        });
    });

    it("returns clean grounded message without calling LLM when customer has no orders", async () => {
        mockOrderFindFirst.mockResolvedValue(null);

        const res = await request(app)
            .post("/api/v1/support/ask")
            .set("Authorization", `Bearer ${makeToken(customerId, Role.CUSTOMER)}`)
            .send({ question: "Where is my order?" });

        expect(res.status).toBe(200);
        expect(res.body.data.orderId).toBeNull();
        expect(res.body.data.grounded).toBe(true);
        expect(mockLlmComplete).not.toHaveBeenCalled();
    });

    it("returns 503 cleanly when AI provider is unconfigured", async () => {
        mockOrderFindUnique.mockResolvedValue({ id: orderId, customerId });
        mockLlmIsConfigured.mockReturnValue(false);

        const res = await request(app)
            .post("/api/v1/support/ask")
            .set("Authorization", `Bearer ${makeToken(customerId, Role.CUSTOMER)}`)
            .send({ question: "Where is my order?", orderId });

        expect(res.status).toBe(503);
        expect(res.body.code).toBe("AI_SERVICE_UNAVAILABLE");
    });

    it("forbids non-admin users from accessing delay intelligence endpoints", async () => {
        const res = await request(app)
            .get("/api/v1/support/delays")
            .set("Authorization", `Bearer ${makeToken(customerId, Role.CUSTOMER)}`);
        expect(res.status).toBe(403);
    });

    it("allows admin to analyze, persist, and retrieve order delay analysis", async () => {
        mockOrderFindUnique.mockResolvedValue({
            id: orderId,
            status: OrderStatus.DELIVERED,
            createdAt: new Date("2026-12-25T10:00:00.000Z"),
            deliveryLatitude: 12.9716,
            deliveryLongitude: 77.6412,
            restaurant: { id: "r1", latitude: 12.975, longitude: 77.606 },
            statusHistory: [
                { previousStatus: null, newStatus: OrderStatus.PLACED, createdAt: new Date("2026-12-25T10:00:00.000Z") },
                { previousStatus: OrderStatus.PLACED, newStatus: OrderStatus.CONFIRMED, createdAt: new Date("2026-12-25T10:02:00.000Z") },
                { previousStatus: OrderStatus.CONFIRMED, newStatus: OrderStatus.READY_FOR_PICKUP, createdAt: new Date("2026-12-25T10:30:00.000Z") },
                { previousStatus: OrderStatus.READY_FOR_PICKUP, newStatus: OrderStatus.OUT_FOR_DELIVERY, createdAt: new Date("2026-12-25T10:35:00.000Z") },
                { previousStatus: OrderStatus.OUT_FOR_DELIVERY, newStatus: OrderStatus.DELIVERED, createdAt: new Date("2026-12-25T10:50:00.000Z") }
            ],
            delivery: {
                status: "DELIVERED",
                assignedAt: new Date("2026-12-25T10:31:00.000Z"),
                arrivedAtRestaurantAt: null,
                pickedUpAt: new Date("2026-12-25T10:35:00.000Z"),
                deliveredAt: new Date("2026-12-25T10:50:00.000Z"),
                cancelledAt: null
            },
            deliveryOffers: [],
            outboxEvents: []
        });
        mockOutboxFindMany.mockResolvedValue([]);
        mockLlmComplete.mockResolvedValueOnce({
            content: JSON.stringify({
                primaryReason: "RESTAURANT_PREPARATION",
                contributingReasons: [],
                confidence: 0.94,
                evidence: ["Preparation exceeded expected 15 minutes by 13 minutes."]
            }),
            toolCalls: [],
            finishReason: "stop",
            model: "gpt-4o-mini-test",
            usage: null
        });
        const now = new Date();
        mockDelayUpsert.mockResolvedValue({
            id: "da-1",
            orderId,
            primaryReason: DelayReason.RESTAURANT_PREPARATION,
            contributingReasons: [],
            delayMinutes: 13,
            confidence: 0.94,
            classificationSource: DelayClassificationSource.AI,
            evidence: ["Preparation exceeded expected 15 minutes by 13 minutes (28 minutes actual)."],
            metrics: {},
            modelDeployment: "gpt-4o-mini-test",
            analyzedAt: now,
            createdAt: now,
            updatedAt: now
        });

        const res = await request(app)
            .post(`/api/v1/support/delays/orders/${orderId}/analyze`)
            .set("Authorization", `Bearer ${makeToken(adminId, Role.ADMIN)}`);

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            success: true,
            data: {
                orderId,
                primaryReason: "RESTAURANT_PREPARATION",
                delayMinutes: 13,
                classificationSource: "AI"
            }
        });
    });
});
