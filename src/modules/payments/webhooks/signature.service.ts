import { createHmac, timingSafeEqual } from "node:crypto";
import { PAYMENT_SIGNATURE_PREFIX } from "../payment.constants.js";

const HEX_64_REGEX = /^[0-9a-f]{64}$/;

/**
 * Computes an HMAC-SHA256 webhook signature over the exact raw HTTP body bytes.
 * Returns canonical format: `sha256=<64-lowercase-hex-chars>`.
 */
export function computeWebhookSignature(rawBody: Buffer, secret: string): string {
    if (!Buffer.isBuffer(rawBody)) {
        throw new TypeError("rawBody must be a Buffer");
    }
    if (!secret) {
        throw new Error("Webhook signing secret must not be empty");
    }

    const digest = createHmac("sha256", secret).update(rawBody).digest("hex");
    return `${PAYMENT_SIGNATURE_PREFIX}${digest}`;
}

export type SignatureVerificationResult =
    | { valid: true }
    | {
          valid: false;
          reason:
              | "MISSING_SIGNATURE"
              | "MALFORMED_SIGNATURE"
              | "INVALID_SIGNATURE"
              | "INVALID_RAW_BODY";
      };

/**
 * Verifies an HMAC-SHA256 signature against the exact raw HTTP request bytes
 * using constant-time comparison (`crypto.timingSafeEqual`).
 */
export function verifyWebhookSignature(
    rawBody: Buffer,
    signatureHeader: string | undefined,
    secret: string
): SignatureVerificationResult {
    if (!Buffer.isBuffer(rawBody)) {
        return { valid: false, reason: "INVALID_RAW_BODY" };
    }

    if (!signatureHeader || signatureHeader.trim().length === 0) {
        return { valid: false, reason: "MISSING_SIGNATURE" };
    }

    const trimmed = signatureHeader.trim();
    if (!trimmed.startsWith(PAYMENT_SIGNATURE_PREFIX)) {
        return { valid: false, reason: "MALFORMED_SIGNATURE" };
    }

    const receivedHex = trimmed.slice(PAYMENT_SIGNATURE_PREFIX.length);
    if (!HEX_64_REGEX.test(receivedHex)) {
        return { valid: false, reason: "MALFORMED_SIGNATURE" };
    }

    const expectedHex = createHmac("sha256", secret).update(rawBody).digest("hex");
    const receivedBuf = Buffer.from(receivedHex, "hex");
    const expectedBuf = Buffer.from(expectedHex, "hex");

    if (receivedBuf.length !== expectedBuf.length) {
        return { valid: false, reason: "INVALID_SIGNATURE" };
    }

    const matches = timingSafeEqual(receivedBuf, expectedBuf);
    return matches ? { valid: true } : { valid: false, reason: "INVALID_SIGNATURE" };
}
