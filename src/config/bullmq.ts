import type { ConnectionOptions } from "bullmq";
import { env } from "./env.js";

/**
 * Dedicated BullMQ connection options so queue producers and blocking workers
 * manage their own Redis connections without contending with the API's `redis` client.
 */
export function getBullMQConnectionOptions(): ConnectionOptions {
    return {
        host: env.REDIS_HOST,
        port: env.REDIS_PORT,
        password: env.REDIS_PASSWORD || undefined,
        maxRetriesPerRequest: null
    };
}
