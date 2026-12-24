import { prisma } from "../config/database.js";
import { redis } from "../config/redis.js";
import { logger } from "../config/logger.js";
import { closeDispatchQueue } from "../modules/dispatch/queues/dispatch.queue.js";
import { closeExpiryQueue } from "../modules/dispatch/queues/expiry.queue.js";
import { createDispatchWorker } from "../modules/dispatch/workers/dispatch.worker.js";
import { createExpiryWorker } from "../modules/dispatch/workers/expiry.worker.js";
import { startOutboxWorker } from "../modules/dispatch/workers/outbox.worker.js";
import { startReconcileWorker } from "../modules/dispatch/workers/reconcile.worker.js";

async function startWorkers(): Promise<void> {
    await prisma.$connect();
    await redis.connect();

    const dispatchWorker = createDispatchWorker();
    const expiryWorker = createExpiryWorker();
    const outboxWorker = startOutboxWorker();
    const reconcileWorker = startReconcileWorker();

    logger.info("Dispatch workers started (dispatch, expiry, outbox, reconcile)");

    let shuttingDown = false;

    const shutdown = async (signal: string) => {
        if (shuttingDown) {
            return;
        }
        shuttingDown = true;
        logger.info({ signal }, "Shutting down dispatch workers");

        await Promise.allSettled([
            outboxWorker.stop(),
            reconcileWorker.stop(),
            dispatchWorker.close(),
            expiryWorker.close(),
            closeDispatchQueue(),
            closeExpiryQueue(),
            prisma.$disconnect(),
            redis.quit()
        ]);

        process.exit(0);
    };

    process.on("SIGINT", () => void shutdown("SIGINT"));
    process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

startWorkers().catch((err) => {
    logger.fatal({ err }, "Failed to start dispatch workers");
    process.exit(1);
});
