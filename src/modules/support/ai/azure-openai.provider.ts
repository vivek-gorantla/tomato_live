import { DefaultAzureCredential, getBearerTokenProvider } from "@azure/identity";
import OpenAI from "openai";
import type {
    ChatCompletionMessageParam,
    ChatCompletionMessageToolCall,
    ChatCompletionTool
} from "openai/resources/chat/completions.js";
import { env } from "../../../config/env.js";
import { logger } from "../../../config/logger.js";
import { AppError } from "../../../shared/errors/app-error.js";
import { SUPPORT_ERROR_CODES } from "../support.constants.js";
import type {
    LlmCompletionRequest,
    LlmCompletionResponse,
    LlmMessage,
    LlmProvider,
    LlmToolCall
} from "./llm-provider.interface.js";

export interface AzureOpenAiConfig {
    baseUrl?: string;
    modelDeployment?: string;
    scope: string;
    timeoutMs: number;
    maxRetries: number;
    enabled: boolean;
}

function isRetryableError(error: unknown): boolean {
    if (!error || typeof error !== "object") {
        return false;
    }

    const status = (error as { status?: number }).status;
    if (status === 429 || (typeof status === "number" && status >= 500)) {
        return true;
    }

    const code = (error as { code?: string }).code;
    return code === "ECONNRESET" || code === "ETIMEDOUT" || code === "EAI_AGAIN";
}

function isTimeoutError(error: unknown): boolean {
    if (!error || typeof error !== "object") {
        return false;
    }
    const name = (error as { name?: string }).name;
    const message = (error as { message?: string }).message ?? "";
    return (
        name === "APIConnectionTimeoutError" ||
        name === "AbortError" ||
        /timed?\s*out/i.test(message)
    );
}

function toOpenAiMessages(messages: LlmMessage[]): ChatCompletionMessageParam[] {
    return messages.map((msg) => {
        if (msg.role === "system") {
            return { role: "system", content: msg.content ?? "" };
        }
        if (msg.role === "user") {
            return { role: "user", content: msg.content ?? "" };
        }
        if (msg.role === "tool") {
            return {
                role: "tool",
                tool_call_id: msg.toolCallId ?? "",
                content: msg.content ?? ""
            };
        }
        return {
            role: "assistant",
            content: msg.content,
            ...(msg.toolCalls && msg.toolCalls.length > 0
                ? {
                      tool_calls: msg.toolCalls.map((tc) => ({
                          id: tc.id,
                          type: "function" as const,
                          function: {
                              name: tc.name,
                              arguments: tc.arguments
                          }
                      }))
                  }
                : {})
        };
    });
}

function extractFunctionToolCalls(
    toolCalls?: ChatCompletionMessageToolCall[]
): LlmToolCall[] {
    if (!toolCalls) {
        return [];
    }
    const result: LlmToolCall[] = [];
    for (const tc of toolCalls) {
        if (tc.type === "function") {
            result.push({
                id: tc.id,
                name: tc.function.name,
                arguments: tc.function.arguments
            });
        }
    }
    return result;
}

/**
 * Normalizes an Azure OpenAI / Microsoft Foundry base URL so the OpenAI SDK
 * always targets a clean trailing-slash base URL (e.g., `https://<res>.openai.azure.com/openai/v1/`).
 */
export function normalizeAzureBaseUrl(baseUrl: string): string {
    const trimmed = baseUrl.trim().replace(/\/+$/, "");
    const parsed = new URL(trimmed);

    if (parsed.pathname === "" || parsed.pathname === "/") {
        return `${parsed.origin}/openai/v1/`;
    }

    return `${parsed.origin}${parsed.pathname}/`;
}

export class AzureOpenAIProvider implements LlmProvider {
    public readonly name = "azure-openai";
    public readonly modelDeployment: string;
    private readonly config: AzureOpenAiConfig;
    private client: OpenAI | null = null;
    private tokenProvider: (() => Promise<string>) | null = null;

    constructor(config?: Partial<AzureOpenAiConfig>) {
        this.config = {
            baseUrl: config?.baseUrl ?? env.AZURE_PROJECT_BASEURL,
            modelDeployment: config?.modelDeployment ?? env.AZURE_MODEL_DEPLOYMENT,
            scope: config?.scope ?? env.AZURE_OPENAI_SCOPE,
            timeoutMs: config?.timeoutMs ?? env.AI_REQUEST_TIMEOUT_MS,
            maxRetries: config?.maxRetries ?? env.AI_MAX_RETRIES,
            enabled: config?.enabled ?? env.AI_ENABLED
        };
        this.modelDeployment = this.config.modelDeployment ?? "";
    }

    public isConfigured(): boolean {
        return Boolean(
            this.config.enabled && this.config.baseUrl && this.config.modelDeployment
        );
    }

    private getClientAndTokenProvider(): {
        client: OpenAI;
        getToken: () => Promise<string>;
    } {
        if (!this.isConfigured()) {
            throw new AppError(
                503,
                "AI support service is currently unavailable",
                SUPPORT_ERROR_CODES.AI_SERVICE_UNAVAILABLE
            );
        }

        if (!this.tokenProvider) {
            const credential = new DefaultAzureCredential();
            this.tokenProvider = getBearerTokenProvider(credential, this.config.scope);
        }

        if (!this.client) {
            const baseURL = normalizeAzureBaseUrl(this.config.baseUrl!);
            // Placeholder apiKey; every request overrides Authorization with a cached Entra ID bearer token.
            this.client = new OpenAI({
                baseURL,
                apiKey: "entra-id",
                timeout: this.config.timeoutMs,
                maxRetries: 0
            });
        }

        return {
            client: this.client,
            getToken: this.tokenProvider
        };
    }

    public async complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse> {
        const { client, getToken } = this.getClientAndTokenProvider();
        const timeoutMs = request.timeoutMs ?? this.config.timeoutMs;
        const tools: ChatCompletionTool[] | undefined = request.tools?.map((tool) => ({
            type: "function",
            function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters
            }
        }));

        const maxAttempts = this.config.maxRetries + 1;
        let lastError: unknown;

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);

            try {
                const bearerToken = await getToken();
                const completion = await client.chat.completions.create(
                    {
                        model: this.config.modelDeployment!,
                        messages: toOpenAiMessages(request.messages),
                        ...(tools && tools.length > 0 ? { tools } : {}),
                        ...(request.toolChoice ? { tool_choice: request.toolChoice } : {}),
                        ...(request.jsonMode
                            ? { response_format: { type: "json_object" } }
                            : {}),
                        ...(request.temperature !== undefined
                            ? { temperature: request.temperature }
                            : {}),
                        ...(request.maxTokens !== undefined
                            ? { max_completion_tokens: request.maxTokens }
                            : {})
                    },
                    {
                        timeout: timeoutMs,
                        signal: controller.signal,
                        headers: {
                            Authorization: `Bearer ${bearerToken}`
                        }
                    }
                );

                const choice = completion.choices[0];
                if (!choice) {
                    throw new AppError(
                        502,
                        "AI service returned an empty completion",
                        SUPPORT_ERROR_CODES.AI_INVALID_RESPONSE
                    );
                }

                return {
                    content: choice.message.content ?? null,
                    toolCalls: extractFunctionToolCalls(choice.message.tool_calls),
                    finishReason: choice.finish_reason ?? null,
                    model: completion.model ?? this.config.modelDeployment!,
                    usage: completion.usage
                        ? {
                              promptTokens: completion.usage.prompt_tokens ?? 0,
                              completionTokens: completion.usage.completion_tokens ?? 0,
                              totalTokens: completion.usage.total_tokens ?? 0
                          }
                        : null
                };
            } catch (error) {
                lastError = error;

                if (error instanceof AppError) {
                    throw error;
                }

                const canRetry = attempt < maxAttempts && isRetryableError(error);
                logger.warn(
                    {
                        attempt,
                        maxAttempts,
                        canRetry,
                        status: (error as { status?: number })?.status,
                        name: (error as { name?: string })?.name,
                        message: (error as { message?: string })?.message
                    },
                    "Azure OpenAI completion attempt failed"
                );

                if (!canRetry) {
                    break;
                }

                // Short linear jittered backoff for transient errors.
                await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
            } finally {
                clearTimeout(timer);
            }
        }

        if (isTimeoutError(lastError)) {
            throw new AppError(
                504,
                "AI support service timed out. Please try again shortly.",
                SUPPORT_ERROR_CODES.AI_REQUEST_TIMEOUT
            );
        }

        throw new AppError(
            503,
            "AI support service is temporarily unavailable",
            SUPPORT_ERROR_CODES.AI_SERVICE_UNAVAILABLE
        );
    }
}

export const defaultAzureOpenAiProvider = new AzureOpenAIProvider();
