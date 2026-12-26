import app from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./config/database.js";
import { redis } from "./config/redis.js";
import { sseHub } from "./modules/tracking/sse/sse-hub.service.js";
import { startDispatchWorkers, type RunningDispatchWorkers } from "./workers/runner.js";

async function bootstrap() {
    let workers: RunningDispatchWorkers | null = null;

    try {
        await prisma.$connect();
        console.log("PostgreSQL connected");

        await redis.connect();
        console.log("Redis connected");

        if (env.RUN_WORKERS) {
            workers = startDispatchWorkers();
        }

        const server = app.listen(env.PORT, () => {
            console.log(`Tomato Live running on port ${env.PORT}`);
        });

        let shuttingDown = false;
        const shutdown = async () => {
            if (shuttingDown) {
                return;
            }
            shuttingDown = true;
            console.log("Shutting down...");

            await sseHub.shutdown().catch(() => {});
            if (workers) {
                await workers.stop().catch(() => {});
            }

            server.close(async () => {
                await Promise.allSettled([
                    prisma.$disconnect(),
                    redis.quit()
                ]);

                process.exit(0);
            });
        };

        process.on("SIGTERM", () => void shutdown());
        process.on("SIGINT", () => void shutdown());

    } catch (error) {
        console.error("Startup failed:", error);
        if (workers) {
            await workers.stop().catch(() => {});
        }
        await Promise.allSettled([
            prisma.$disconnect(),
            redis.quit()
        ]);
        process.exit(1);
    }
}

bootstrap();
