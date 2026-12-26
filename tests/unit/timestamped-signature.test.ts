import {
    computeTimestampedWebhookSignature,
    verifyTimestampedWebhookSignature
} from "../../src/modules/payments/webhooks/timestamped-signature.service.js";

describe("timestamped webhook signature (t=<unix>,v1=<hex>)", () => {
    const secret = "whsec_aiopen_r2_test";
    const rawBody = Buffer.from(
        JSON.stringify({
            id: "evt_123",
            type: "payment.succeeded",
            data: { order_id: "00000000-0000-4000-8000-000000000001", amount: 25000 }
        }),
        "utf8"
    );
    const now = 1_760_000_000;

    it("accepts a valid signature inside the tolerance window", () => {
        const header = computeTimestampedWebhookSignature(rawBody, secret, now - 30);
        const res = verifyTimestampedWebhookSignature({
            rawBody,
            signatureHeader: header,
            secret,
            toleranceSeconds: 300,
            nowSeconds: now
        });
        expect(res).toEqual({ valid: true, timestamp: now - 30 });
    });

    it("rejects an expired (replayed) timestamp outside the tolerance window", () => {
        const header = computeTimestampedWebhookSignature(rawBody, secret, now - 301);
        const res = verifyTimestampedWebhookSignature({
            rawBody,
            signatureHeader: header,
            secret,
            toleranceSeconds: 300,
            nowSeconds: now
        });
        expect(res).toEqual({ valid: false, reason: "TIMESTAMP_OUT_OF_RANGE" });
    });

    it("rejects a future timestamp outside the tolerance window", () => {
        const header = computeTimestampedWebhookSignature(rawBody, secret, now + 301);
        const res = verifyTimestampedWebhookSignature({
            rawBody,
            signatureHeader: header,
            secret,
            toleranceSeconds: 300,
            nowSeconds: now
        });
        expect(res).toEqual({ valid: false, reason: "TIMESTAMP_OUT_OF_RANGE" });
    });

    it("rejects a forged signature signed with the wrong secret", () => {
        const header = computeTimestampedWebhookSignature(rawBody, "wrong_secret", now);
        const res = verifyTimestampedWebhookSignature({
            rawBody,
            signatureHeader: header,
            secret,
            toleranceSeconds: 300,
            nowSeconds: now
        });
        expect(res).toEqual({ valid: false, reason: "INVALID_SIGNATURE" });
    });

    it("rejects a tampered body even with an otherwise valid timestamp", () => {
        const header = computeTimestampedWebhookSignature(rawBody, secret, now);
        const tampered = Buffer.from(rawBody.toString("utf8").replace("25000", "1"), "utf8");
        const res = verifyTimestampedWebhookSignature({
            rawBody: tampered,
            signatureHeader: header,
            secret,
            toleranceSeconds: 300,
            nowSeconds: now
        });
        expect(res).toEqual({ valid: false, reason: "INVALID_SIGNATURE" });
    });

    it("rejects missing or malformed signature headers", () => {
        expect(
            verifyTimestampedWebhookSignature({
                rawBody,
                signatureHeader: undefined,
                secret,
                toleranceSeconds: 300,
                nowSeconds: now
            })
        ).toEqual({ valid: false, reason: "MISSING_SIGNATURE" });

        expect(
            verifyTimestampedWebhookSignature({
                rawBody,
                signatureHeader: "sha256=deadbeef",
                secret,
                toleranceSeconds: 300,
                nowSeconds: now
            })
        ).toEqual({ valid: false, reason: "MALFORMED_SIGNATURE" });
    });
});
