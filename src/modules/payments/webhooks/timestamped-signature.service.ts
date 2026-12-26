import { createHmac, timingSafeEqual } from "node:crypto";

const UNIX_SECONDS_REGEX = /^\d+$/;
const HEX_64_REGEX = /^[0-9a-f]{64}$/;

export type TimestampedSignatureResult =
    | { valid: true; timestamp: number }
    | {
          valid: false;
          reason:
              | "INVALID_RAW_BODY"
              | "MISSING_SIGNATURE"
              | "MALFORMED_SIGNATURE"
              | "TIMESTAMP_OUT_OF_RANGE"
              | "INVALID_SIGNATURE";
      };

/**
 * Computes `t=<unixSeconds>,v1=<hex HMAC-SHA256(secret, "<t>.<rawBody>")>`.
 */
export function computeTimestampedWebhookSignature(
    rawBody: Buffer,
    secret: string,
    timestampSeconds: number = Math.floor(Date.now() / 1000)
): string {
    if (!Buffer.isBuffer(rawBody)) {
        throw new TypeError("rawBody must be a Buffer");
    }
    if (!secret) {
        throw new Error("Webhook signing secret must not be empty");
    }

    const signedPayload = Buffer.concat([
        Buffer.from(`${timestampSeconds}.`, "utf8"),
        rawBody
    ]);
    const digest = createHmac("sha256", secret).update(signedPayload).digest("hex");
    return `t=${timestampSeconds},v1=${digest}`;
}

function parseSignatureHeader(
    header: string
): { timestamp: number; signatures: string[] } | null {
    const parts = header
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean);

    let timestamp: number | null = null;
    const signatures: string[] = [];

    for (const part of parts) {
        const eqIdx = part.indexOf("=");
        if (eqIdx <= 0) {
            return null;
        }
        const key = part.slice(0, eqIdx).trim();
        const value = part.slice(eqIdx + 1).trim();

        if (key === "t") {
            if (!UNIX_SECONDS_REGEX.test(value)) {
                return null;
            }
            const parsed = Number(value);
            if (!Number.isSafeInteger(parsed) || parsed <= 0) {
                return null;
            }
            timestamp = parsed;
        } else if (key === "v1") {
            if (!HEX_64_REGEX.test(value)) {
                return null;
            }
            signatures.push(value);
        }
    }

    if (timestamp === null || signatures.length === 0) {
        return null;
    }

    return { timestamp, signatures };
}

/**
 * Verifies Stripe-style `X-Signature: t=<unix>,v1=<hex>` over `"<t>.<rawBody>"`
 * with constant-time HMAC comparison and timestamp replay-window enforcement.
 */
export function verifyTimestampedWebhookSignature(params: {
    rawBody: Buffer;
    signatureHeader: string | undefined;
    secret: string;
    toleranceSeconds: number;
    nowSeconds?: number;
}): TimestampedSignatureResult {
    const {
        rawBody,
        signatureHeader,
        secret,
        toleranceSeconds,
        nowSeconds = Math.floor(Date.now() / 1000)
    } = params;

    if (!Buffer.isBuffer(rawBody)) {
        return { valid: false, reason: "INVALID_RAW_BODY" };
    }

    if (!signatureHeader || signatureHeader.trim().length === 0) {
        return { valid: false, reason: "MISSING_SIGNATURE" };
    }

    const parsed = parseSignatureHeader(signatureHeader.trim());
    if (!parsed) {
        return { valid: false, reason: "MALFORMED_SIGNATURE" };
    }

    if (Math.abs(nowSeconds - parsed.timestamp) > toleranceSeconds) {
        return { valid: false, reason: "TIMESTAMP_OUT_OF_RANGE" };
    }

    const signedPayload = Buffer.concat([
        Buffer.from(`${parsed.timestamp}.`, "utf8"),
        rawBody
    ]);
    const expectedHex = createHmac("sha256", secret).update(signedPayload).digest("hex");
    const expectedBuf = Buffer.from(expectedHex, "hex");

    for (const sig of parsed.signatures) {
        const receivedBuf = Buffer.from(sig, "hex");
        if (
            receivedBuf.length === expectedBuf.length &&
            timingSafeEqual(receivedBuf, expectedBuf)
        ) {
            return { valid: true, timestamp: parsed.timestamp };
        }
    }

    return { valid: false, reason: "INVALID_SIGNATURE" };
}
