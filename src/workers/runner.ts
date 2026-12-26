import { logger } from "../config/logger.js";
import { closeDispatchQueue } from "../modules/dispatch/queues/dispatch.queue.js";
import { closeExpiryQueue } from "../modules/dispatch/queues/expiry.queue.js";
import { createDispatchWorker } from "../modules/dispatch/workers/dispatch.worker.js";
import { createExpiryWorker } from "../modules/dispatch/workers/expiry.worker.js";
import { startOutboxWorker } from "../modules/dispatch/workers/outbox.worker.js";
import { startReconcileWorker } from "../modules/dispatch/workers/reconcile.worker.js";

export interface RunningDispatchWorkers {
    stop: () => Promise<void>;
}

export function startDispatchWorkers(): RunningDispatchWorkers {
    const dispatchWorker = createDispatchWorker();
    const expiryWorker = createExpiryWorker();
    const outboxWorker = startOutboxWorker();
    const reconcileWorker = startReconcileWorker();

    logger.info("Dispatch workers started (dispatch, expiry, outbox, reconcile)");

    let stopped = false;

    return {
        async stop() {
            if (stopped) {
                return;
            }
            stopped = true;
            await Promise.allSettled([
                outboxWorker.stop(),
                reconcileWorker.stop(),
                dispatchWorker.close(),
                expiryWorker.close(),
                closeDispatchQueue(),
                closeExpiryQueue()
            ]);
        }
    };
}
