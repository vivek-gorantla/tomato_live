import { env } from "../../../config/env.js";
import { logger } from "../../../config/logger.js";
import { AppError } from "../../../shared/errors/app-error.js";
import { SUPPORT_ERROR_CODES, type SupportSource } from "../support.constants.js";
import {
    executeSupportTool,
    serializeToolResult,
    SUPPORT_TOOL_DEFINITIONS,
    type ToolExecutionContext
} from "../tools/support.tools.js";
import {
    AI_SUPPORT_SYSTEM_PROMPT,
    formatCustomerQuestionMessage
} from "./ai-support.prompt.js";
import type {
    RunSupportAssistantInput,
    RunSupportAssistantResult
} from "./ai-support.types.js";
import { defaultAzureOpenAiProvider } from "./azure-openai.provider.js";
import type { LlmMessage, LlmProvider, LlmTokenUsage } from "./llm-provider.interface.js";

function addUsage(acc: LlmTokenUsage, next: LlmTokenUsage | null): void {
    if (!next) return;
    acc.promptTokens += next.promptTokens;
    acc.completionTokens += next.completionTokens;
    acc.totalTokens += next.totalTokens;
}

export interface AiSupportServiceOptions {
    llmProvider?: LlmProvider;
    maxIterations?: number;
    maxOutputTokens?: number;
}

export async function runSupportAssistant(
    input: RunSupportAssistantInput,
    options: AiSupportServiceOptions = {}
): Promise<RunSupportAssistantResult> {
    const provider = options.llmProvider ?? defaultAzureOpenAiProvider;
    const maxIterations = options.maxIterations ?? env.AI_MAX_TOOL_ITERATIONS;
    const maxOutputTokens = options.maxOutputTokens ?? env.AI_MAX_OUTPUT_TOKENS;

    if (!provider.isConfigured()) {
        throw new AppError(
            503,
            "AI support service is currently unavailable",
            SUPPORT_ERROR_CODES.AI_SERVICE_UNAVAILABLE
        );
    }

    const startedAt = Date.now();
    const context: ToolExecutionContext = {
        customerId: input.customerId,
        orderId: input.orderId
    };

    const messages: LlmMessage[] = [
        { role: "system", content: AI_SUPPORT_SYSTEM_PROMPT },
        { role: "user", content: formatCustomerQuestionMessage(input.question) }
    ];

    const toolsCalledSet = new Set<string>();
    const sourcesSet = new Set<SupportSource>();
    const unavailableSet = new Set<string>();
    const usage: LlmTokenUsage = {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0
    };

    let iterations = 0;
    let finalAnswer: string | null = null;
    let forcedGroundingAttempted = false;

    for (let i = 0; i < maxIterations; i++) {
        iterations = i + 1;

        const completion = await provider.complete({
            messages,
            tools: SUPPORT_TOOL_DEFINITIONS,
            toolChoice: "auto",
            temperature: 0.1,
            maxTokens: maxOutputTokens
        });

        addUsage(usage, completion.usage);

        if (completion.toolCalls.length > 0) {
            messages.push({
                role: "assistant",
                content: completion.content,
                toolCalls: completion.toolCalls
            });

            const results = await Promise.all(
                completion.toolCalls.map(async (toolCall) => {
                    const output = await executeSupportTool(
                        toolCall.name,
                        context,
                        toolCall.arguments
                    );
                    return { toolCall, output };
                })
            );

            for (const { toolCall, output } of results) {
                toolsCalledSet.add(toolCall.name);
                for (const source of output.sources) {
                    sourcesSet.add(source);
                }
                for (const unavailable of output.unavailableData) {
                    unavailableSet.add(unavailable);
                }

                messages.push({
                    role: "tool",
                    toolCallId: toolCall.id,
                    content: serializeToolResult(output.data)
                });
            }

            continue;
        }

        // Defense-in-depth: never trust an answer produced without reading any backend tool.
        if (sourcesSet.size === 0 && !forcedGroundingAttempted) {
            forcedGroundingAttempted = true;
            const [details, timeline] = await Promise.all([
                executeSupportTool("get_order_details", context),
                executeSupportTool("get_order_timeline", context)
            ]);

            for (const [name, out] of [
                ["get_order_details", details],
                ["get_order_timeline", timeline]
            ] as const) {
                toolsCalledSet.add(name);
                for (const source of out.sources) {
                    sourcesSet.add(source);
                }
                for (const unavailable of out.unavailableData) {
                    unavailableSet.add(unavailable);
                }
                messages.push({
                    role: "user",
                    content: `Verified backend data from ${name}:\n${serializeToolResult(out.data)}\nPlease answer the customer's question strictly using this verified data.`
                });
            }

            continue;
        }

        if (completion.content && completion.content.trim().length > 0) {
            finalAnswer = completion.content.trim();
            break;
        }
    }

    // If tool loop reached max iterations or returned empty text, force one final synthesis call without tools.
    if (!finalAnswer) {
        const synthesis = await provider.complete({
            messages: [
                ...messages,
                {
                    role: "user",
                    content:
                        "Provide your final concise answer using ONLY the verified tool results already retrieved. Clearly state if any requested information is unavailable."
                }
            ],
            toolChoice: "none",
            temperature: 0.1,
            maxTokens: maxOutputTokens
        });

        addUsage(usage, synthesis.usage);
        finalAnswer = synthesis.content?.trim() || null;
    }

    if (!finalAnswer) {
        throw new AppError(
            502,
            "AI support service could not generate a valid answer",
            SUPPORT_ERROR_CODES.AI_INVALID_RESPONSE
        );
    }

    const toolsCalled = Array.from(toolsCalledSet);
    const sources = Array.from(sourcesSet);
    const unavailableData = Array.from(unavailableSet);
    const grounded = sources.length > 0;
    const latencyMs = Date.now() - startedAt;

    logger.info(
        {
            requestId: input.requestId,
            customerId: input.customerId,
            orderId: input.orderId,
            provider: provider.name,
            modelDeployment: provider.modelDeployment,
            toolsCalled,
            sources,
            unavailableData,
            grounded,
            iterations,
            latencyMs,
            promptTokens: usage.promptTokens,
            completionTokens: usage.completionTokens,
            totalTokens: usage.totalTokens
        },
        "AI support request completed"
    );

    return {
        answer: finalAnswer,
        sources,
        grounded,
        toolsCalled,
        unavailableData,
        iterations,
        usage,
        latencyMs
    };
}
