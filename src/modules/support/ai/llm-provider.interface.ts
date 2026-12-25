export type LlmRole = "system" | "user" | "assistant" | "tool";

export interface LlmToolCall {
    id: string;
    name: string;
    arguments: string;
}

export interface LlmMessage {
    role: LlmRole;
    content: string | null;
    toolCallId?: string;
    toolCalls?: LlmToolCall[];
}

export interface LlmToolDefinition {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
}

export interface LlmTokenUsage {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
}

export interface LlmCompletionRequest {
    messages: LlmMessage[];
    tools?: LlmToolDefinition[];
    toolChoice?: "auto" | "none";
    jsonMode?: boolean;
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
}

export interface LlmCompletionResponse {
    content: string | null;
    toolCalls: LlmToolCall[];
    finishReason: string | null;
    model: string;
    usage: LlmTokenUsage | null;
}

export interface LlmProvider {
    readonly name: string;
    readonly modelDeployment: string;
    isConfigured(): boolean;
    complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse>;
}
