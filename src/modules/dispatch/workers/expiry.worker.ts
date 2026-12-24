import { Worker, type Job } from "bullmq";
import { getBullMQConnectionOptions } from "../../../config/bullmq.js";
import { logger } from "../../../config/logger.js";
import { DISPATCH_QUEUES } from "../dispatch.constants.js";
import { expireDeliveryOffer } from "../delivery-offer.service.js";
import type { ExpireOfferJobData } from "../queues/expiry.queue.js";

export async function handleExpiryJob(data: ExpireOfferJobData): Promise<void> {
    await expireDeliveryOffer(data.offerId);
}

export function createExpiryWorker(): Worker<ExpireOfferJobData> {
    const worker = new Worker<ExpireOfferJobData>(
        DISPATCH_QUEUES.OFFER_EXPIRY,
        async (job: Job<ExpireOfferJobData>) => {
            await handleExpiryJob(job.data);
        },
        {
            connection: getBullMQConnectionOptions(),
            concurrency: 10
        }
    );

    worker.on("failed", (job, err) => {
        logger.error(
            { err, jobId: job?.id, offerId: job?.data.offerId },
            "Offer expiry worker job failed"
        );
    });

    worker.on("error", (err) => {
        logger.error({ err }, "Offer expiry worker error");
    });

    return worker;
}
