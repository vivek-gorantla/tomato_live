import { logger } from "../../../config/logger.js";
import type { LlmToolDefinition } from "../ai/llm-provider.interface.js";
import { SUPPORT_LIMITS, type SupportSource } from "../support.constants.js";
import { getDeliveryEtaTool, getDeliveryStatusTool } from "./delivery.tools.js";
import { getOrderDetailsTool, getOrderTimelineTool } from "./order.tools.js";

export interface ToolExecutionContext {
    customerId: string;
    orderId: string;
}

export interface ToolExecutionOutput {
    sources: SupportSource[];
    unavailableData: string[];
    data: Record<string, unknown>;
}

export type SupportToolName =
    | "get_order_details"
    | "get_order_timeline"
    | "get_delivery_status"
    | "get_delivery_eta";

type ToolHandler = (context: ToolExecutionContext) => Promise<ToolExecutionOutput>;

const TOOL_HANDLERS: Record<SupportToolName, ToolHandler> = {
    get_order_details: getOrderDetailsTool,
    get_order_timeline: (context) => getOrderTimelineTool(context),
    get_delivery_status: getDeliveryStatusTool,
    get_delivery_eta: getDeliveryEtaTool
};

/**
 * Tool schemas intentionally omit `orderId` so the LLM cannot select or spoof
 * another customer's order. All handlers strictly bind the server-verified
 * `{ customerId, orderId }` execution context.
 */
export const SUPPORT_TOOL_DEFINITIONS: LlmToolDefinition[] = [
    {
        name: "get_order_details",
        description:
            "Fetch current order status, restaurant name, ordered items, total amount, and any cancellation/rejection reason for the authenticated customer's order.",
        parameters: {
            type: "object",
            properties: {},
            additionalProperties: false
        }
    },
    {
        name: "get_order_timeline",
        description:
            "Fetch lifecycle timestamps (placed, confirmed, preparing, ready for pickup, rider assigned, picked up, delivered), elapsed durations, and expected preparation SLA to explain why an order may be delayed.",
        parameters: {
            type: "object",
            properties: {},
            additionalProperties: false
        }
    },
    {
        name: "get_delivery_status",
        description:
            "Fetch rider assignment status, delivery offer attempt summary, delivery phase, and live rider location status (with staleness protection).",
        parameters: {
            type: "object",
            properties: {},
            additionalProperties: false
        }
    },
    {
        name: "get_delivery_eta",
        description:
            "Fetch a reliable estimated time of arrival (ETA) if fresh location and coordinate data are available; otherwise returns available=false with an explicit reason.",
        parameters: {
            type: "object",
            properties: {},
            additionalProperties: false
        }
    }
];

export function isAllowedSupportTool(name: string): name is SupportToolName {
    return Object.prototype.hasOwnProperty.call(TOOL_HANDLERS, name);
}

export function serializeToolResult(data: Record<string, unknown>): string {
    const serialized = JSON.stringify(data);
    if (serialized.length <= SUPPORT_LIMITS.MAX_TOOL_RESULT_BYTES) {
        return serialized;
    }
    return JSON.stringify({
        available: false,
        reason: "TOOL_PAYLOAD_TRUNCATED"
    });
}

export async function executeSupportTool(
    toolName: string,
    context: ToolExecutionContext,
    rawArgs?: string
): Promise<ToolExecutionOutput> {
    if (!isAllowedSupportTool(toolName)) {
        logger.warn(
            { toolName, orderId: context.orderId, customerId: context.customerId },
            "Security event: LLM attempted to invoke disallowed support tool"
        );
        return {
            sources: [],
            unavailableData: [],
            data: {
                available: false,
                error: "UNKNOWN_TOOL"
            }
        };
    }

    // Warn if the LLM attempted to supply unexpected arguments (e.g., spoofed orderId via prompt injection).
    if (rawArgs && rawArgs.trim() !== "" && rawArgs.trim() !== "{}") {
        logger.warn(
            { toolName, orderId: context.orderId, customerId: context.customerId },
            "Ignored untrusted LLM tool arguments; enforced server-bound order context"
        );
    }

    try {
        return await TOOL_HANDLERS[toolName](context);
    } catch (error) {
        logger.error(
            { err: error, toolName, orderId: context.orderId, customerId: context.customerId },
            "Support tool execution failed"
        );
        return {
            sources: [],
            unavailableData: [toolName],
            data: {
                available: false,
                error: "TOOL_EXECUTION_FAILED"
            }
        };
    }
}
