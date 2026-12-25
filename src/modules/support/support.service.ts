import { prisma } from "../../config/database.js";
import { logger } from "../../config/logger.js";
import { AppError } from "../../shared/errors/app-error.js";
import { ORDER_ERROR_CODES } from "../orders/order.constants.js";
import {
    runSupportAssistant,
    type AiSupportServiceOptions
} from "./ai/ai-support.service.js";
import {
    TERMINAL_ORDER_STATUSES
} from "./support.constants.js";
import type { AskSupportInput } from "./support.schema.js";
import type { AskSupportResponseData, SupportActor } from "./support.types.js";

async function resolveTargetOrderIdForCustomer(
    customerId: string,
    requestedOrderId?: string
): Promise<string | null> {
    if (requestedOrderId) {
        const order = await prisma.order.findUnique({
            where: { id: requestedOrderId },
            select: {
                id: true,
                customerId: true
            }
        });

        if (!order) {
            throw new AppError(404, "Order not found", ORDER_ERROR_CODES.ORDER_NOT_FOUND);
        }

        if (order.customerId !== customerId) {
            logger.warn(
                { orderId: requestedOrderId, actorId: customerId },
                "Security event: unauthorized AI support order access attempt"
            );
            throw new AppError(
                403,
                "You do not have permission to access support for this order",
                ORDER_ERROR_CODES.ORDER_FORBIDDEN
            );
        }

        return order.id;
    }

    // Auto-select the customer's most recent active order first.
    const activeOrder = await prisma.order.findFirst({
        where: {
            customerId,
            status: {
                notIn: [...TERMINAL_ORDER_STATUSES]
            }
        },
        orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
        select: { id: true }
    });

    if (activeOrder) {
        return activeOrder.id;
    }

    // Fall back to the most recent order (e.g., recently delivered/cancelled).
    const latestOrder = await prisma.order.findFirst({
        where: { customerId },
        orderBy: [{ createdAt: "desc" }],
        select: { id: true }
    });

    return latestOrder?.id ?? null;
}

export async function askCustomerSupport(
    actor: SupportActor,
    input: AskSupportInput,
    options?: AiSupportServiceOptions & { requestId?: string }
): Promise<AskSupportResponseData> {
    const orderId = await resolveTargetOrderIdForCustomer(actor.id, input.orderId);

    if (!orderId) {
        return {
            answer: "I couldn't find any orders on your account yet. Please place an order or specify an order ID once you have one.",
            orderId: null,
            sources: [],
            grounded: true,
            meta: {
                toolsCalled: [],
                unavailableData: ["orders"]
            }
        };
    }

    const result = await runSupportAssistant(
        {
            customerId: actor.id,
            orderId,
            question: input.question,
            requestId: options?.requestId
        },
        options
    );

    return {
        answer: result.answer,
        orderId,
        sources: result.sources,
        grounded: result.grounded,
        meta: {
            toolsCalled: result.toolsCalled,
            unavailableData: result.unavailableData
        }
    };
}
