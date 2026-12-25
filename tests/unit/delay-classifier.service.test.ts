import { jest } from "@jest/globals";
import {
    DelayClassificationSource,
    DelayReason,
    DeliveryStatus,
    OrderStatus,
    OutboxStatus
} from "../../src/generated/prisma/enums.js";
import type { LlmProvider } from "../../src/modules/support/ai/llm-provider.interface.js";

const mockFindOrderForDelayAnalysis = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUpsertDelayAnalysis = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockFindDelayAnalysisByOrderId = jest.fn<(...args: unknown[]) => Promise<unknown>>();

jest.unstable_mockModule(
    "../../src/modules/support/delay-intelligence/delay.repository.js",
    () => ({
        findOrderForDelayAnalysis: mockFindOrderForDelayAnalysis,
        upsertDelayAnalysis: mockUpsertDelayAnalysis,
        findDelayAnalysisByOrderId: mockFindDelayAnalysisByOrderId
    })
);

jest.unstable_mockModule("../../src/config/logger.js", () => ({
    logger: {
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
        debug: jest.fn()
    }
}));

const { analyzeOrderDelay } = await import(
    "../../src/modules/support/delay-intelligence/delay-classifier.service.js"
);

describe("delay classifier service (unit)", () => {
    const delayedOrder = {
        id: "22222222-2222-4222-8222-222222222222",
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
            status: DeliveryStatus.DELIVERED,
            assignedAt: new Date("2026-12-25T10:31:00.000Z"),
            arrivedAtRestaurantAt: null,
            pickedUpAt: new Date("2026-12-25T10:35:00.000Z"),
            deliveredAt: new Date("2026-12-25T10:50:00.000Z"),
            cancelledAt: null
        },
        deliveryOffers: [],
        outboxEvents: [
            {
                eventType: "ORDER_READY_FOR_PICKUP",
                status: OutboxStatus.PUBLISHED,
                attempts: 1,
                createdAt: new Date("2026-12-25T10:30:00.000Z"),
                publishedAt: new Date("2026-12-25T10:30:02.000Z"),
                lastError: null
            }
        ]
    };

    beforeEach(() => {
        jest.clearAllMocks();
        mockFindOrderForDelayAnalysis.mockResolvedValue(delayedOrder);
        mockUpsertDelayAnalysis.mockImplementation(async (params: unknown) => {
            const p = params as Record<string, unknown>;
            return {
                id: "da-1",
                ...p,
                analyzedAt: new Date().toISOString(),
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            };
        });
    });

    it("persists AI classification with backend-calculated delayMinutes and anchored evidence", async () => {
        const provider: LlmProvider = {
            name: "mock",
            modelDeployment: "gpt-test",
            isConfigured: () => true,
            complete: async () => ({
                content: JSON.stringify({
                    primaryReason: "RESTAURANT_PREPARATION",
                    contributingReasons: ["RESTAURANT_PREPARATION"], // duplicate should be stripped
                    confidence: 0.96,
                    evidence: ["Restaurant prep ran long"]
                }),
                toolCalls: [],
                finishReason: "stop",
                model: "gpt-test",
                usage: null
            })
        };

        const result = await analyzeOrderDelay(delayedOrder.id, { llmProvider: provider });

        expect(result.primaryReason).toBe(DelayReason.RESTAURANT_PREPARATION);
        expect(result.contributingReasons).toEqual([]);
        expect(result.delayMinutes).toBe(13);
        expect(result.confidence).toBe(0.96);
        expect(result.classificationSource).toBe(DelayClassificationSource.AI);
        expect(result.evidence.some((e) => e.includes("13 minutes"))).toBe(true);
    });

    it("overrides unsupported LLM delay reasons with deterministic primary reason", async () => {
        const provider: LlmProvider = {
            name: "mock",
            modelDeployment: "gpt-test",
            isConfigured: () => true,
            complete: async () => ({
                content: JSON.stringify({
                    primaryReason: "DELIVERY_TRANSIT", // zero transit signal in backend metrics
                    contributingReasons: [],
                    confidence: 0.95,
                    evidence: ["Guessed transit issue"]
                }),
                toolCalls: [],
                finishReason: "stop",
                model: "gpt-test",
                usage: null
            })
        };

        const result = await analyzeOrderDelay(delayedOrder.id, { llmProvider: provider });

        expect(result.primaryReason).toBe(DelayReason.RESTAURANT_PREPARATION);
        expect(result.confidence).toBeLessThanOrEqual(0.6);
    });

    it("falls back to deterministic classification when LLM fails", async () => {
        const provider: LlmProvider = {
            name: "mock",
            modelDeployment: "gpt-test",
            isConfigured: () => true,
            complete: async () => {
                throw new Error("Azure timeout");
            }
        };

        const result = await analyzeOrderDelay(delayedOrder.id, { llmProvider: provider });

        expect(result.primaryReason).toBe(DelayReason.RESTAURANT_PREPARATION);
        expect(result.classificationSource).toBe(
            DelayClassificationSource.DETERMINISTIC_FALLBACK
        );
        expect(result.delayMinutes).toBe(13);
    });
});
