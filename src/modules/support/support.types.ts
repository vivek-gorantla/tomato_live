import type {
    DelayClassificationSource,
    DelayReason,
    Role
} from "../../generated/prisma/enums.js";
import type { SupportSource } from "./support.constants.js";

export interface SupportActor {
    id: string;
    role: Role;
}

export interface AskSupportResponseData {
    answer: string;
    orderId: string | null;
    sources: SupportSource[];
    grounded: boolean;
    meta: {
        toolsCalled: string[];
        unavailableData: string[];
    };
}

export interface DelayAnalysisDto {
    id: string;
    orderId: string;
    primaryReason: DelayReason;
    contributingReasons: DelayReason[];
    delayMinutes: number;
    confidence: number | null;
    classificationSource: DelayClassificationSource;
    evidence: string[];
    metrics: Record<string, unknown>;
    modelDeployment: string | null;
    analyzedAt: string;
    createdAt: string;
    updatedAt: string;
}

export interface PaginatedDelayAnalyses {
    items: DelayAnalysisDto[];
    pagination: {
        page: number;
        limit: number;
        total: number;
        totalPages: number;
    };
}
