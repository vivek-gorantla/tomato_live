import type { SupportSource } from "../support.constants.js";
import type { LlmTokenUsage } from "./llm-provider.interface.js";

export interface RunSupportAssistantInput {
    customerId: string;
    orderId: string;
    question: string;
    requestId?: string;
}

export interface RunSupportAssistantResult {
    answer: string;
    sources: SupportSource[];
    grounded: boolean;
    toolsCalled: string[];
    unavailableData: string[];
    iterations: number;
    usage: LlmTokenUsage;
    latencyMs: number;
}
