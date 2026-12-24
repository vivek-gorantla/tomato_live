import { Queue } from "bullmq";
import { getBullMQConnectionOptions } from "../../../config/bullmq.js";
import {
    DISPATCH_QUEUES,
    DISPATCH_RETRY_CONFIG
} from "../dispatch.constants.js";

export interface DispatchOrderJobData {
    orderId: string;
    attempt?: number;
}

export const DISPATCH_JOB_NAME = "dispatch-order";

let dispatchQueueInstance: Queue<DispatchOrderJobData> | null = null;

export function getDispatchQueue(): Queue<DispatchOrderJobData> {
    if (!dispatchQueueInstance) {
        dispatchQueueInstance = new Queue<DispatchOrderJobData>(DISPATCH_QUEUES.DISPATCH, {
            connection: getBullMQConnectionOptions(),
            defaultJobOptions: {
                attempts: 5,
                backoff: {
                    type: "exponential",
                    delay: 2_000
                },
                removeOnComplete: { count: 1000 },
                removeOnFail: { count: 5000 }
            }
        });
    }
    return dispatchQueueInstance;
}

export function computeNoRiderRetryDelayMs(attempt: number): number {
    const exponent = Math.max(0, attempt - 1);
    return Math.min(
        DISPATCH_RETRY_CONFIG.NO_RIDER_INITIAL_DELAY_MS * Math.pow(2, exponent),
        DISPATCH_RETRY_CONFIG.NO_RIDER_MAX_DELAY_MS
    );
}

export async function enqueueDispatchOrder(
    orderId: string,
    options?: {
        delayMs?: number;
        jobId?: string;
        attempt?: number;
    }
): Promise<void> {
    const queue = getDispatchQueue();
    await queue.add(
        DISPATCH_JOB_NAME,
        {
            orderId,
            attempt: options?.attempt ?? 1
        },
        {
            delay: options?.delayMs ?? 0,
            ...(options?.jobId ? { jobId: options.jobId } : {})
        }
    );
}

export async function closeDispatchQueue(): Promise<void> {
    if (dispatchQueueInstance) {
        await dispatchQueueInstance.close();
        dispatchQueueInstance = null;
    }
}
