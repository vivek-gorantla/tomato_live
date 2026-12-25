import { Request, Response } from "express";
import {
    analyzeOrderDelay,
    getOrderDelayAnalysis
} from "./delay-intelligence/delay-classifier.service.js";
import { listDelayAnalyses } from "./delay-intelligence/delay.repository.js";
import type { AskSupportInput, ListDelayAnalysesQuery } from "./support.schema.js";
import { askCustomerSupport } from "./support.service.js";

export async function askSupportHandler(req: Request, res: Response) {
    const body = req.body as AskSupportInput;
    const data = await askCustomerSupport(
        {
            id: req.user!.id,
            role: req.user!.role
        },
        body,
        {
            requestId: typeof req.id === "string" ? req.id : undefined
        }
    );

    res.status(200).json({
        success: true,
        data
    });
}

export async function analyzeOrderDelayHandler(_req: Request, res: Response) {
    const { id } = res.locals.params as { id: string };
    const analysis = await analyzeOrderDelay(id);

    res.status(200).json({
        success: true,
        data: analysis
    });
}

export async function getOrderDelayAnalysisHandler(_req: Request, res: Response) {
    const { id } = res.locals.params as { id: string };
    const analysis = await getOrderDelayAnalysis(id);

    res.status(200).json({
        success: true,
        data: analysis
    });
}

export async function listDelayAnalysesHandler(_req: Request, res: Response) {
    const query = res.locals.query as ListDelayAnalysesQuery;
    const result = await listDelayAnalyses(query);

    res.status(200).json({
        success: true,
        data: result
    });
}
