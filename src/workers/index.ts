import { prisma } from "../config/database.js";
import { redis } from "../config/redis.js";
import { logger } from "../config/logger.js";
import { startDispatchWorkers } from "./runner.js";

async function startWorkers(): Promise<void> {
    await prisma.$connect();
    await redis.connect();

    const workers = startDispatchWorkers();

    let shuttingDown = false;

    const shutdown = async (signal: string) => {
        if (shuttingDown) {
            return;
        }
        shuttingDown = true;
        logger.info({ signal }, "Shutting down dispatch workers");

        await Promise.allSettled([
            workers.stop(),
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
