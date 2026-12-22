
import { pinoHttp } from "pino-http";
import { randomUUID } from "crypto";
import { logger } from "../config/logger.js";

export const requestLogger = pinoHttp({
    logger,

    genReqId: (req, res) => {
        const requestId = randomUUID();
        res.setHeader("X-Request-ID", requestId);
        return requestId;
    },

    customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return "error";
        if (res.statusCode >= 400) return "warn";
        return "info";
    }
});
