import { jest } from "@jest/globals";
import { Role } from "../../src/generated/prisma/enums.js";

const mockRedis = {
    set: jest.fn(),
    getdel: jest.fn(),
    lrange: jest.fn(),
    incr: jest.fn(),
    pipeline: jest.fn()
};

jest.unstable_mockModule("../../src/config/redis.js", () => ({
    redis: mockRedis
}));

const { issueSseTicket, consumeSseTicket } = await import(
    "../../src/modules/tracking/sse/sse-ticket.service.js"
);
const { getBufferedTrackingEventsAfter, SseHub } = await import(
    "../../src/modules/tracking/sse/sse-hub.service.js"
);

describe("SSE ticket service", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("issues a 60s ticket and consumes it once with matching orderId", async () => {
        mockRedis.set.mockResolvedValue("OK");

        const issued = await issueSseTicket(
            { id: "user-1", role: Role.CUSTOMER },
            "order-1"
        );
        expect(issued.expiresIn).toBe(60);
        expect(issued.ticket.length).toBeGreaterThanOrEqual(24);
        expect(mockRedis.set).toHaveBeenCalledTimes(1);

        const storedJson = mockRedis.set.mock.calls[0][1] as string;
        mockRedis.getdel.mockResolvedValueOnce(storedJson);

        const actor = await consumeSseTicket(issued.ticket, "order-1");
        expect(actor).toEqual({ id: "user-1", role: Role.CUSTOMER });

        // Replay attempt must fail because getdel removed the key.
        mockRedis.getdel.mockResolvedValueOnce(null);
        await expect(consumeSseTicket(issued.ticket, "order-1")).rejects.toMatchObject({
            statusCode: 401,
            code: "INVALID_SSE_TICKET"
        });
    });

    it("rejects tickets bound to a different order", async () => {
        mockRedis.getdel.mockResolvedValueOnce(
            JSON.stringify({
                userId: "user-1",
                role: Role.CUSTOMER,
                orderId: "order-A",
                createdAt: new Date().toISOString()
            })
        );

        await expect(consumeSseTicket("ticket-123", "order-B")).rejects.toMatchObject({
            statusCode: 401,
            code: "INVALID_SSE_TICKET"
        });
    });
});

describe("SSE replay buffer and hub limits", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("replays events strictly newer than Last-Event-ID in ascending order", async () => {
        // Redis LPUSH stores newest first.
        mockRedis.lrange.mockResolvedValueOnce([
            JSON.stringify({ id: "12", seq: 12, event: "rider.location_updated", orderId: "o1", data: {}, emittedAt: "" }),
            JSON.stringify({ id: "11", seq: 11, event: "delivery.status_changed", orderId: "o1", data: {}, emittedAt: "" }),
            JSON.stringify({ id: "10", seq: 10, event: "rider.location_updated", orderId: "o1", data: {}, emittedAt: "" })
        ]);

        const res = await getBufferedTrackingEventsAfter("o1", 10);
        expect(res.gapDetected).toBe(false);
        expect(res.events.map((e) => e.seq)).toEqual([11, 12]);
    });

    it("flags gapDetected when Last-Event-ID is older than retained buffer", async () => {
        mockRedis.lrange.mockResolvedValueOnce([
            JSON.stringify({ id: "60", seq: 60, event: "rider.location_updated", orderId: "o1", data: {}, emittedAt: "" }),
            JSON.stringify({ id: "59", seq: 59, event: "rider.location_updated", orderId: "o1", data: {}, emittedAt: "" })
        ]);

        const res = await getBufferedTrackingEventsAfter("o1", 50);
        expect(res.gapDetected).toBe(true);
        expect(res.events).toEqual([]);
    });

    it("allows fresh Hub connection checks when under limits", () => {
        const hub = new SseHub();
        expect(() => hub.assertConnectionLimits("u1", "o1")).not.toThrow();
    });
});
