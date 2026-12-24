import { jest } from "@jest/globals";
import { DeliveryOfferStatus } from "../../src/generated/prisma/enums.js";

const mockLoggerInfo = jest.fn();
const mockLoggerWarn = jest.fn();

jest.unstable_mockModule("../../src/config/logger.js", () => ({
    logger: {
        info: mockLoggerInfo,
        warn: mockLoggerWarn,
        error: jest.fn(),
        debug: jest.fn()
    }
}));

const {
    getRiderNotificationService,
    loggerRiderNotificationService,
    notifyOfferCreatedSafely,
    notifyOfferExpiredSafely,
    setRiderNotificationService
} = await import(
    "../../src/modules/dispatch/notifications/rider-notification.service.js"
);

describe("rider notification service (unit)", () => {
    const sampleOffer = {
        id: "offer-1",
        orderId: "order-1",
        riderId: "rider-1",
        status: DeliveryOfferStatus.PENDING as "PENDING",
        expiresAt: new Date("2026-12-24T12:00:30.000Z")
    };

    afterEach(() => {
        setRiderNotificationService(loggerRiderNotificationService);
        jest.clearAllMocks();
    });

    it("uses loggerRiderNotificationService by default", async () => {
        expect(getRiderNotificationService()).toBe(loggerRiderNotificationService);

        await notifyOfferCreatedSafely("rider-1", sampleOffer);
        await notifyOfferExpiredSafely("rider-1", "offer-1", "order-1");

        expect(mockLoggerInfo).toHaveBeenCalledTimes(2);
        expect(mockLoggerWarn).not.toHaveBeenCalled();
    });

    it("swallows adapter failures and logs a warning so dispatch flows never fail", async () => {
        const failingAdapter = {
            notifyOfferCreated: jest.fn<() => Promise<void>>().mockRejectedValue(
                new Error("Socket disconnected")
            ),
            notifyOfferExpired: jest.fn<() => Promise<void>>().mockRejectedValue(
                new Error("Push gateway timeout")
            )
        };
        setRiderNotificationService(failingAdapter);

        await expect(
            notifyOfferCreatedSafely("rider-1", sampleOffer)
        ).resolves.toBeUndefined();
        await expect(
            notifyOfferExpiredSafely("rider-1", "offer-1", "order-1")
        ).resolves.toBeUndefined();

        expect(failingAdapter.notifyOfferCreated).toHaveBeenCalledWith("rider-1", sampleOffer);
        expect(failingAdapter.notifyOfferExpired).toHaveBeenCalledWith(
            "rider-1",
            "offer-1",
            "order-1"
        );
        expect(mockLoggerWarn).toHaveBeenCalledTimes(2);
    });
});
