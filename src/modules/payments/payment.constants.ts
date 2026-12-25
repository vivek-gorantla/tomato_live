import { PaymentProviderType, PaymentStatus } from "../../generated/prisma/enums.js";

export const PAYMENT_IDEMPOTENCY_HEADER = "idempotency-key";
export const PAYMENT_IDEMPOTENCY_REPLAYED_HEADER = "Idempotency-Replayed";
export const PAYMENT_SIGNATURE_HEADER = "x-payment-signature";
export const PAYMENT_EVENT_ID_HEADER = "x-payment-event-id";
export const PAYMENT_SIGNATURE_PREFIX = "sha256=";

export const PAYMENT_EVENTS = {
    ORDER_CONFIRMED: "ORDER_CONFIRMED"
} as const;

export const PAYMENT_WEBHOOK_EVENT_TYPES = {
    PAYMENT_SUCCEEDED: "payment.succeeded",
    PAYMENT_FAILED: "payment.failed"
} as const;

export const PAYMENT_REDIS_CHANNELS = {
    ORDER_EVENTS: "events:orders"
} as const;

export const DEFAULT_PAYMENT_PROVIDER = PaymentProviderType.MOCK;

export const PAYMENT_ERROR_CODES = {
    IDEMPOTENCY_KEY_REQUIRED: "PAYMENT_IDEMPOTENCY_KEY_REQUIRED",
    INVALID_IDEMPOTENCY_KEY: "INVALID_PAYMENT_IDEMPOTENCY_KEY",
    IDEMPOTENCY_KEY_CONFLICT: "PAYMENT_IDEMPOTENCY_KEY_CONFLICT",
    ORDER_NOT_FOUND: "ORDER_NOT_FOUND",
    ORDER_FORBIDDEN: "ORDER_FORBIDDEN",
    ORDER_NOT_ELIGIBLE_FOR_PAYMENT: "ORDER_NOT_ELIGIBLE_FOR_PAYMENT",
    ORDER_ALREADY_PAID: "ORDER_ALREADY_PAID",
    PAYMENT_ALREADY_PENDING: "PAYMENT_ALREADY_PENDING",
    PAYMENT_NOT_FOUND: "PAYMENT_NOT_FOUND",
    PAYMENT_FORBIDDEN: "PAYMENT_FORBIDDEN",
    PAYMENT_INVALID_STATE: "PAYMENT_INVALID_STATE",
    INVALID_PAYMENT_AMOUNT: "INVALID_PAYMENT_AMOUNT",
    PROVIDER_INITIATION_FAILED: "PROVIDER_INITIATION_FAILED",
    WEBHOOK_MISSING_HEADERS: "WEBHOOK_MISSING_HEADERS",
    WEBHOOK_INVALID_SIGNATURE: "WEBHOOK_INVALID_SIGNATURE",
    WEBHOOK_INVALID_PAYLOAD: "WEBHOOK_INVALID_PAYLOAD",
    MOCK_PAYMENTS_DISABLED: "MOCK_PAYMENTS_DISABLED",
    MOCK_WEBHOOK_DELIVERY_FAILED: "MOCK_WEBHOOK_DELIVERY_FAILED"
} as const;

export const PAYMENT_TERMINAL_STATUSES: ReadonlySet<PaymentStatus> = new Set([
    PaymentStatus.SUCCEEDED,
    PaymentStatus.FAILED
]);

export const PAYMENT_DETAIL_SELECT = {
    id: true,
    orderId: true,
    customerId: true,
    provider: true,
    providerReference: true,
    amountPaise: true,
    currency: true,
    status: true,
    attemptNumber: true,
    idempotencyKey: true,
    failureCode: true,
    failureReason: true,
    paidAt: true,
    createdAt: true,
    updatedAt: true
} as const;

export const MOCK_SIMULATION_CONFIG = {
    MAX_DELAY_MS: 10_000,
    DEFAULT_DELIVERY_RETRIES: 3,
    REQUEST_TIMEOUT_MS: 5_000
} as const;
