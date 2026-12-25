
import pino from "pino";

import "dotenv/config";

export const logger = pino({
    level: process.env.LOG_LEVEL || "info",

    transport:
        process.env.NODE_ENV === "development"
            ? {
                target: "pino-pretty",
                options: {
                    colorize: true,
                    translateTime: "SYS:standard"
                }
            }
            : undefined,

    redact: [
        "password",
        "req.body.password",
        "*.password",
        "*.passwordHash",
        "*.token",
        "*.accessToken",
        "*.refreshToken",
        "*.tokenHash",
        "*.webhookSecret",
        "*.secret",
        "*.apiKey",
        "apiKey",
        "AZURE_OPENAI_API_KEY",
        "req.headers.authorization",
        "req.headers.cookie",
        'req.headers["api-key"]',
        'req.headers["x-payment-signature"]',
        'res.headers["set-cookie"]'
    ]
});
