
import { Redis } from "ioredis";
import { env } from "./env.js";
import { logger } from "./logger.js";

export const redis = new Redis({
    host: env.REDIS_HOST,
    port: env.REDIS_PORT,
    password: env.REDIS_PASSWORD || undefined,

    lazyConnect: true,
    maxRetriesPerRequest: null,

    retryStrategy(times) {
        const delay = Math.min(times * 500, 5000);

        logger.warn(
            { attempt: times, delay },
            "Redis reconnecting"
        );

        return delay;
    },

    enableReadyCheck: true
});

redis.on("ready", () => {
    logger.info("Redis is ready");
});

redis.on("error", (error) => {
    logger.error({ error }, "Redis connection error");
});

redis.on("reconnecting", () => {
    logger.warn("Redis reconnecting");
});
