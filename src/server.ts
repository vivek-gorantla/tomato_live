
import app from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./config/database.js";
import { redis } from "./config/redis.js";
import { sseHub } from "./modules/tracking/sse/sse-hub.service.js";

async function bootstrap() {
    try {
        await prisma.$connect();
        console.log("PostgreSQL connected");

        await redis.connect();
        console.log("Redis connected");

        const server = app.listen(env.PORT, () => {
            console.log(`Tomato Live running on port ${env.PORT}`);
        });

        const shutdown = async () => {
            console.log("Shutting down...");

            await sseHub.shutdown().catch(() => {});

            server.close(async () => {
                await Promise.allSettled([
                    prisma.$disconnect(),
                    redis.quit()
                ]);

                process.exit(0);
            });
        };

        process.on("SIGTERM", shutdown);
        process.on("SIGINT", shutdown);

    } catch (error) {
        console.error("Startup failed:", error);
        await Promise.allSettled([
            prisma.$disconnect(),
            redis.quit()
        ]);
        process.exit(1);
    }
}

bootstrap();
