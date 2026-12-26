import type { Request, Response } from "express";
import { processEvalPaymentWebhook } from "./eval-webhook.service.js";

export async function evalPaymentWebhookHandler(
    req: Request,
    res: Response
): Promise<void> {
    const rawBody = req.body as Buffer;
    const signatureHeader = req.get("x-signature");

    const result = await processEvalPaymentWebhook({
        rawBody,
        signatureHeader
    });

    res.status(200).json(result);
}
