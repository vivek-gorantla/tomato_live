import { Worker, type Job } from "bullmq";
import { getBullMQConnectionOptions } from "../../../config/bullmq.js";
import { logger } from "../../../config/logger.js";
import {
    DISPATCH_QUEUES,
    DISPATCH_RETRY_CONFIG
} from "../dispatch.constants.js";
import { dispatchOrder } from "../dispatch.engine.js";
import {
    computeNoRiderRetryDelayMs,
    enqueueDispatchOrder,
    type DispatchOrderJobData
} from "../queues/dispatch.queue.js";

export async function handleDispatchJob(data: DispatchOrderJobData): Promise<void> {
    const attempt = data.attempt ?? 1;
    const result = await dispatchOrder(data.orderId);

    if (result.dispatched || result.reason !== "NO_ELIGIBLE_RIDERS") {
        return;
    }

    if (attempt >= DISPATCH_RETRY_CONFIG.MAX_DISPATCH_ATTEMPTS) {
        logger.warn(
            { orderId: data.orderId, attempt },
            "Reached max immediate dispatch retries; order left READY_FOR_PICKUP for reconciliation"
        );
        return;
    }

    const nextAttempt = attempt + 1;
    const delayMs = computeNoRiderRetryDelayMs(attempt);

    await enqueueDispatchOrder(data.orderId, {
        attempt: nextAttempt,
        delayMs,
        // Include timestamp so retries never collide with retained completed jobs in BullMQ.
        jobId: `dispatch-${data.orderId}-retry-${nextAttempt}-${Date.now()}`
    });

    logger.info(
        { orderId: data.orderId, nextAttempt, delayMs },
        "Scheduled delayed dispatch retry after NO_ELIGIBLE_RIDERS"
    );
}

export function createDispatchWorker(): Worker<DispatchOrderJobData> {
    const worker = new Worker<DispatchOrderJobData>(
        DISPATCH_QUEUES.DISPATCH,
        async (job: Job<DispatchOrderJobData>) => {
            await handleDispatchJob(job.data);
        },
        {
            connection: getBullMQConnectionOptions(),
            concurrency: 5
        }
    );

    worker.on("failed", (job, err) => {
        logger.error(
            { err, jobId: job?.id, orderId: job?.data.orderId },
            "Dispatch worker job failed"
        );
    });

    worker.on("error", (err) => {
        logger.error({ err }, "Dispatch worker error");
    });

    return worker;
}
