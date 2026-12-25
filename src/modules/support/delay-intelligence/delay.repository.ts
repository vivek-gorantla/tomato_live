import { Prisma } from "../../../generated/prisma/client.js";
import type {
    DelayClassificationSource,
    DelayReason
} from "../../../generated/prisma/enums.js";
import { prisma } from "../../../config/database.js";
import { DISPATCH_EVENTS } from "../../dispatch/dispatch.constants.js";
import type { ListDelayAnalysesQuery } from "../support.schema.js";
import type { DelayAnalysisDto, PaginatedDelayAnalyses } from "../support.types.js";
import type { DelayAnalysisOrderInput } from "./delay.types.js";

function mapToDto(row: {
    id: string;
    orderId: string;
    primaryReason: DelayReason;
    contributingReasons: DelayReason[];
    delayMinutes: number;
    confidence: number | null;
    classificationSource: DelayClassificationSource;
    evidence: Prisma.JsonValue;
    metrics: Prisma.JsonValue;
    modelDeployment: string | null;
    analyzedAt: Date;
    createdAt: Date;
    updatedAt: Date;
}): DelayAnalysisDto {
    const evidence = Array.isArray(row.evidence)
        ? row.evidence.filter((item): item is string => typeof item === "string")
        : [];
    const metrics =
        row.metrics && typeof row.metrics === "object" && !Array.isArray(row.metrics)
            ? (row.metrics as Record<string, unknown>)
            : {};

    return {
        id: row.id,
        orderId: row.orderId,
        primaryReason: row.primaryReason,
        contributingReasons: row.contributingReasons,
        delayMinutes: row.delayMinutes,
        confidence: row.confidence,
        classificationSource: row.classificationSource,
        evidence,
        metrics,
        modelDeployment: row.modelDeployment,
        analyzedAt: row.analyzedAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString()
    };
}

export async function findOrderForDelayAnalysis(
    orderId: string
): Promise<DelayAnalysisOrderInput | null> {
    const order = await prisma.order.findUnique({
        where: { id: orderId },
        select: {
            id: true,
            status: true,
            createdAt: true,
            deliveryLatitude: true,
            deliveryLongitude: true,
            restaurant: {
                select: {
                    id: true,
                    latitude: true,
                    longitude: true
                }
            },
            statusHistory: {
                orderBy: { createdAt: "asc" },
                select: {
                    previousStatus: true,
                    newStatus: true,
                    createdAt: true
                }
            },
            delivery: {
                select: {
                    status: true,
                    assignedAt: true,
                    arrivedAtRestaurantAt: true,
                    pickedUpAt: true,
                    deliveredAt: true,
                    cancelledAt: true
                }
            },
            deliveryOffers: {
                orderBy: { createdAt: "asc" },
                select: {
                    status: true,
                    createdAt: true,
                    respondedAt: true,
                    expiresAt: true
                }
            }
        }
    });

    if (!order) {
        return null;
    }

    const outboxEvents = await prisma.outboxEvent.findMany({
        where: {
            aggregateId: orderId,
            eventType: DISPATCH_EVENTS.ORDER_READY_FOR_PICKUP
        },
        orderBy: { createdAt: "asc" },
        select: {
            eventType: true,
            status: true,
            attempts: true,
            createdAt: true,
            publishedAt: true,
            lastError: true
        }
    });

    return {
        ...order,
        outboxEvents
    };
}

export async function upsertDelayAnalysis(params: {
    orderId: string;
    primaryReason: DelayReason;
    contributingReasons: DelayReason[];
    delayMinutes: number;
    confidence: number | null;
    classificationSource: DelayClassificationSource;
    metrics: Record<string, unknown>;
    evidence: string[];
    modelDeployment: string | null;
    analyzedAt?: Date;
}): Promise<DelayAnalysisDto> {
    const analyzedAt = params.analyzedAt ?? new Date();
    const metricsJson = JSON.parse(JSON.stringify(params.metrics)) as Prisma.InputJsonValue;
    const evidenceJson = JSON.parse(JSON.stringify(params.evidence)) as Prisma.InputJsonValue;

    const row = await prisma.orderDelayAnalysis.upsert({
        where: { orderId: params.orderId },
        create: {
            orderId: params.orderId,
            primaryReason: params.primaryReason,
            contributingReasons: params.contributingReasons,
            delayMinutes: params.delayMinutes,
            confidence: params.confidence,
            classificationSource: params.classificationSource,
            metrics: metricsJson,
            evidence: evidenceJson,
            modelDeployment: params.modelDeployment,
            analyzedAt
        },
        update: {
            primaryReason: params.primaryReason,
            contributingReasons: params.contributingReasons,
            delayMinutes: params.delayMinutes,
            confidence: params.confidence,
            classificationSource: params.classificationSource,
            metrics: metricsJson,
            evidence: evidenceJson,
            modelDeployment: params.modelDeployment,
            analyzedAt
        }
    });

    return mapToDto(row);
}

export async function findDelayAnalysisByOrderId(
    orderId: string
): Promise<DelayAnalysisDto | null> {
    const row = await prisma.orderDelayAnalysis.findUnique({
        where: { orderId }
    });
    return row ? mapToDto(row) : null;
}

export async function listDelayAnalyses(
    query: ListDelayAnalysesQuery
): Promise<PaginatedDelayAnalyses> {
    const where: Prisma.OrderDelayAnalysisWhereInput = {
        ...(query.primaryReason !== undefined ? { primaryReason: query.primaryReason } : {}),
        ...(query.minDelayMinutes !== undefined
            ? { delayMinutes: { gte: query.minDelayMinutes } }
            : {}),
        ...(query.restaurantId !== undefined
            ? { order: { restaurantId: query.restaurantId } }
            : {}),
        ...(query.from || query.to
            ? {
                  analyzedAt: {
                      ...(query.from ? { gte: new Date(query.from) } : {}),
                      ...(query.to ? { lte: new Date(query.to) } : {})
                  }
              }
            : {})
    };

    const skip = (query.page - 1) * query.limit;

    const [rows, total] = await Promise.all([
        prisma.orderDelayAnalysis.findMany({
            where,
            orderBy: [{ analyzedAt: "desc" }, { id: "asc" }],
            skip,
            take: query.limit
        }),
        prisma.orderDelayAnalysis.count({ where })
    ]);

    return {
        items: rows.map(mapToDto),
        pagination: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages: Math.ceil(total / query.limit)
        }
    };
}
