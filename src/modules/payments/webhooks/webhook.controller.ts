import { Request, Response } from "express";
import {
    PAYMENT_EVENT_ID_HEADER,
    PAYMENT_SIGNATURE_HEADER
} from "../payment.constants.js";
import { processPaymentWebhook } from "./webhook.service.js";

export async function mockPaymentWebhookHandler(
    req: Request,
    res: Response
): Promise<void> {
    const rawBody = req.body as Buffer;
    const signatureHeader = req.get(PAYMENT_SIGNATURE_HEADER);
    const eventIdHeader = req.get(PAYMENT_EVENT_ID_HEADER);

    const result = await processPaymentWebhook({
        rawBody,
        signatureHeader,
        eventIdHeader
    });

    res.status(200).json({
        success: true,
        data: result
    });
}
