import { z } from "zod";
import {
    DelayClassificationSource,
    DelayReason
} from "../../../generated/prisma/enums.js";
import { logger } from "../../../config/logger.js";
import { AppError } from "../../../shared/errors/app-error.js";
import { ORDER_ERROR_CODES } from "../../orders/order.constants.js";
import { defaultAzureOpenAiProvider } from "../ai/azure-openai.provider.js";
import type { LlmProvider } from "../ai/llm-provider.interface.js";
import { SUPPORT_ERROR_CODES } from "../support.constants.js";
import type { DelayAnalysisDto } from "../support.types.js";
import {
    buildDelayClassifierUserMessage,
    DELAY_CLASSIFIER_SYSTEM_PROMPT
} from "./delay-classifier.prompt.js";
import { calculateDelayMetrics } from "./delay-rules.js";
import {
    findDelayAnalysisByOrderId,
    findOrderForDelayAnalysis,
    upsertDelayAnalysis
} from "./delay.repository.js";
import type { DelayMetrics } from "./delay.types.js";

const aiDelayOutputSchema = z.object({
    primaryReason: z.nativeEnum(DelayReason),
    contributingReasons: z.array(z.nativeEnum(DelayReason)).default([]),
    confidence: z.number().min(0).max(1),
    evidence: z.array(z.string().trim().min(1).max(300)).max(10).default([])
});

export interface ClassifyDelayOptions {
    llmProvider?: LlmProvider;
    now?: Date;
}

function validateAndAnchorClassification(
    rawContent: string,
    metrics: DelayMetrics
): {
    primaryReason: DelayReason;
    contributingReasons: DelayReason[];
    confidence: number;
    evidence: string[];
} {
    let parsedJson: unknown;
    try {
        parsedJson = JSON.parse(rawContent);
    } catch {
        throw new Error("LLM returned non-JSON delay classification");
    }

    const parsed = aiDelayOutputSchema.safeParse(parsedJson);
    if (!parsed.success) {
        throw new Error("LLM delay classification failed schema validation");
    }

    const allowedCandidates = new Set<DelayReason>([
        ...metrics.candidateReasons,
        DelayReason.UNKNOWN
    ]);

    let primaryReason = parsed.data.primaryReason;
    let confidence = Number(parsed.data.confidence.toFixed(2));

    // Reject hallucinated primary reasons with zero objective backend signal.
    if (!allowedCandidates.has(primaryReason)) {
        logger.warn(
            {
                orderId: metrics.orderId,
                llmPrimaryReason: primaryReason,
                candidateReasons: metrics.candidateReasons
            },
            "LLM returned unsupported delay reason; anchoring to deterministic classification"
        );
        primaryReason = metrics.deterministicPrimaryReason;
        confidence = Math.min(confidence, 0.6);
    }

    const contributingReasons = Array.from(
        new Set(
            parsed.data.contributingReasons.filter(
                (reason) =>
                    reason !== primaryReason &&
                    reason !== DelayReason.NONE &&
                    reason !== DelayReason.UNKNOWN &&
                    allowedCandidates.has(reason)
            )
        )
    );

    // Anchor evidence to authoritative backend facts so measurable numbers are never lost.
    const evidence =
        metrics.deterministicEvidence.length > 0
            ? Array.from(new Set([...metrics.deterministicEvidence, ...parsed.data.evidence])).slice(0, 10)
            : parsed.data.evidence.slice(0, 10);

    return {
        primaryReason,
        contributingReasons,
        confidence,
        evidence
    };
}

export async function analyzeOrderDelay(
    orderId: string,
    options: ClassifyDelayOptions = {}
): Promise<DelayAnalysisDto> {
    const order = await findOrderForDelayAnalysis(orderId);
    if (!order) {
        throw new AppError(404, "Order not found", ORDER_ERROR_CODES.ORDER_NOT_FOUND);
    }

    const now = options.now ?? new Date();
    const metrics = calculateDelayMetrics(order, now);
    const provider = options.llmProvider ?? defaultAzureOpenAiProvider;

    let primaryReason = metrics.deterministicPrimaryReason;
    let contributingReasons = metrics.deterministicContributingReasons;
    let confidence: number | null = null;
    let classificationSource: DelayClassificationSource =
        DelayClassificationSource.DETERMINISTIC_FALLBACK;
    let evidence =
        metrics.deterministicEvidence.length > 0
            ? metrics.deterministicEvidence
            : metrics.hasSufficientData
              ? ["All measured lifecycle stages completed within expected SLA thresholds."]
              : ["Insufficient lifecycle timestamps to establish a reliable delay reason."];
    let modelDeployment: string | null = null;

    // Only invoke the LLM when there are objective delay signals to classify.
    if (metrics.candidateReasons.length > 0 && provider.isConfigured()) {
        try {
            const response = await provider.complete({
                messages: [
                    { role: "system", content: DELAY_CLASSIFIER_SYSTEM_PROMPT },
                    { role: "user", content: buildDelayClassifierUserMessage(metrics) }
                ],
                jsonMode: true,
                temperature: 0,
                maxTokens: 350
            });

            if (!response.content) {
                throw new Error("LLM returned empty delay classification content");
            }

            const validated = validateAndAnchorClassification(response.content, metrics);
            primaryReason = validated.primaryReason;
            contributingReasons = validated.contributingReasons;
            confidence = validated.confidence;
            evidence = validated.evidence;
            classificationSource = DelayClassificationSource.AI;
            modelDeployment = provider.modelDeployment || response.model;
        } catch (error) {
            logger.warn(
                { err: error, orderId },
                "AI delay classification failed; using deterministic fallback"
            );
            primaryReason = metrics.deterministicPrimaryReason;
            contributingReasons = metrics.deterministicContributingReasons;
            confidence = metrics.hasSufficientData ? 0.75 : null;
            classificationSource = DelayClassificationSource.DETERMINISTIC_FALLBACK;
        }
    } else if (metrics.hasSufficientData && metrics.candidateReasons.length === 0) {
        confidence = 1;
    }

    const persisted = await upsertDelayAnalysis({
        orderId,
        primaryReason,
        contributingReasons,
        delayMinutes: metrics.totalDelayMinutes,
        confidence,
        classificationSource,
        metrics: metrics as unknown as Record<string, unknown>,
        evidence,
        modelDeployment,
        analyzedAt: now
    });

    logger.info(
        {
            orderId,
            primaryReason: persisted.primaryReason,
            delayMinutes: persisted.delayMinutes,
            classificationSource: persisted.classificationSource
        },
        "Order delay analysis persisted"
    );

    return persisted;
}

export async function getOrderDelayAnalysis(orderId: string): Promise<DelayAnalysisDto> {
    const analysis = await findDelayAnalysisByOrderId(orderId);
    if (!analysis) {
        throw new AppError(
            404,
            "Delay analysis not found for this order",
            SUPPORT_ERROR_CODES.DELAY_ANALYSIS_NOT_FOUND
        );
    }
    return analysis;
}
