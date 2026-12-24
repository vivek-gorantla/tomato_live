import { Queue } from "bullmq";
import { getBullMQConnectionOptions } from "../../../config/bullmq.js";
import { DISPATCH_QUEUES } from "../dispatch.constants.js";

export interface ExpireOfferJobData {
    offerId: string;
}

export const EXPIRE_OFFER_JOB_NAME = "expire-offer";

let expiryQueueInstance: Queue<ExpireOfferJobData> | null = null;

export function getExpiryQueue(): Queue<ExpireOfferJobData> {
    if (!expiryQueueInstance) {
        expiryQueueInstance = new Queue<ExpireOfferJobData>(DISPATCH_QUEUES.OFFER_EXPIRY, {
            connection: getBullMQConnectionOptions(),
            defaultJobOptions: {
                attempts: 5,
                backoff: {
                    type: "exponential",
                    delay: 1_000
                },
                removeOnComplete: { count: 1000 },
                removeOnFail: { count: 5000 }
            }
        });
    }
    return expiryQueueInstance;
}

export async function enqueueOfferExpiry(
    offerId: string,
    expiresAt: Date
): Promise<void> {
    const queue = getExpiryQueue();
    const delayMs = Math.max(0, expiresAt.getTime() - Date.now());

    await queue.add(
        EXPIRE_OFFER_JOB_NAME,
        { offerId },
        {
            delay: delayMs,
            jobId: `expire-${offerId}`
        }
    );
}

export async function closeExpiryQueue(): Promise<void> {
    if (expiryQueueInstance) {
        await expiryQueueInstance.close();
        expiryQueueInstance = null;
    }
}
