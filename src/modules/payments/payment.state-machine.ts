import { PaymentStatus } from "../../generated/prisma/enums.js";

export type PaymentTransitionDecision =
    | { action: "APPLY"; nextStatus: PaymentStatus }
    | { action: "NOOP"; reason: "ALREADY_IN_TARGET_STATE" }
    | { action: "IGNORE"; reason: string };

const ALLOWED_PAYMENT_TRANSITIONS: Readonly<
    Record<PaymentStatus, ReadonlySet<PaymentStatus>>
> = {
    [PaymentStatus.PENDING]: new Set([PaymentStatus.SUCCEEDED, PaymentStatus.FAILED]),
    [PaymentStatus.SUCCEEDED]: new Set(),
    [PaymentStatus.FAILED]: new Set()
};

export function canTransitionPaymentStatus(
    current: PaymentStatus,
    target: PaymentStatus
): boolean {
    return ALLOWED_PAYMENT_TRANSITIONS[current].has(target);
}

/**
 * Evaluates a webhook-driven payment status transition strictly without ever
 * downgrading SUCCEEDED or silently overwriting terminal FAILED states.
 */
export function evaluatePaymentTransition(
    current: PaymentStatus,
    target: PaymentStatus
): PaymentTransitionDecision {
    if (current === target) {
        return { action: "NOOP", reason: "ALREADY_IN_TARGET_STATE" };
    }

    if (canTransitionPaymentStatus(current, target)) {
        return { action: "APPLY", nextStatus: target };
    }

    if (current === PaymentStatus.SUCCEEDED && target === PaymentStatus.FAILED) {
        return { action: "IGNORE", reason: "CANNOT_DOWNGRADE_SUCCEEDED_PAYMENT" };
    }

    if (current === PaymentStatus.FAILED && target === PaymentStatus.SUCCEEDED) {
        return { action: "IGNORE", reason: "PAYMENT_ALREADY_FAILED" };
    }

    return {
        action: "IGNORE",
        reason: `INVALID_PAYMENT_TRANSITION_${current}_TO_${target}`
    };
}
