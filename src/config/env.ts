import "dotenv/config";
import { z } from "zod";

const envSchema = z
    .object({
        NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
        PORT: z.coerce.number().int().positive().default(5000),
        TRUST_PROXY: z.coerce.number().int().min(0).default(0),

        DATABASE_URL: z.string().min(1),
        REDIS_HOST: z.string().default("localhost"),
        REDIS_PORT: z.coerce.number().int().positive().default(6379),
        REDIS_PASSWORD: z.string().optional(),

        JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
        JWT_REFRESH_SECRET: z.string().min(32, "JWT_REFRESH_SECRET must be at least 32 characters"),
        JWT_ISSUER: z.string().min(1).default("tomato-live"),
        JWT_AUDIENCE: z.string().min(1).default("tomato-live-api"),
        JWT_ACCESS_EXPIRES_IN: z.string().min(1).default("15m"),
        JWT_REFRESH_EXPIRES_IN: z.string().min(1).default("7d"),

        BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),

        CORS_ORIGINS: z
            .string()
            .default("http://localhost:3000")
            .transform((val) =>
                val
                    .split(",")
                    .map((origin) => origin.trim())
                    .filter(Boolean)
            ),
        COOKIE_DOMAIN: z.string().optional(),

        PAYMENT_WEBHOOK_SECRET: z.string().min(16).optional(),
        PAYMENT_WEBHOOK_TOLERANCE_SECONDS: z.coerce
            .number()
            .int()
            .min(30)
            .max(3600)
            .default(300),
        PAYMENT_CURRENCY: z
            .string()
            .trim()
            .toUpperCase()
            .regex(/^[A-Z]{3}$/, "PAYMENT_CURRENCY must be a 3-letter ISO currency code")
            .default("INR"),
        ENABLE_MOCK_PAYMENTS: z
            .enum(["true", "false"])
            .optional()
            .transform((val) => (val === undefined ? undefined : val === "true")),
        MOCK_PAYMENT_WEBHOOK_URL: z.string().url().optional(),
        ENABLE_EVAL_HOOKS: z
            .enum(["true", "false"])
            .optional()
            .transform((val) => (val === undefined ? undefined : val === "true")),
        RUN_WORKERS: z
            .enum(["true", "false"])
            .optional()
            .transform((val) => (val === undefined ? undefined : val === "true")),

        AZURE_PROJECT_BASEURL: z.string().url().optional(),
        AZURE_MODEL_DEPLOYMENT: z.string().min(1).optional(),
        AZURE_OPENAI_SCOPE: z
            .string()
            .min(1)
            .default("https://cognitiveservices.azure.com/.default"),
        AI_ENABLED: z
            .enum(["true", "false"])
            .optional()
            .transform((val) => (val === undefined ? undefined : val === "true")),
        AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(15_000),
        AI_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(1),
        AI_MAX_TOOL_ITERATIONS: z.coerce.number().int().min(1).max(8).default(4),
        AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(64).max(4096).default(512)
    })
    .superRefine((data, ctx) => {
        if (data.NODE_ENV === "production") {
            if (!data.PAYMENT_WEBHOOK_SECRET || data.PAYMENT_WEBHOOK_SECRET.length < 16) {
                ctx.addIssue({
                    code: "custom",
                    path: ["PAYMENT_WEBHOOK_SECRET"],
                    message:
                        "PAYMENT_WEBHOOK_SECRET must be set and at least 16 characters in production"
                });
            }
            if (data.ENABLE_MOCK_PAYMENTS === true) {
                ctx.addIssue({
                    code: "custom",
                    path: ["ENABLE_MOCK_PAYMENTS"],
                    message: "ENABLE_MOCK_PAYMENTS cannot be enabled in production"
                });
            }
        }

        if (data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET) {
            ctx.addIssue({
                code: "custom",
                path: ["JWT_REFRESH_SECRET"],
                message: "JWT_REFRESH_SECRET must differ from JWT_ACCESS_SECRET"
            });
        }

        if (data.CORS_ORIGINS.includes("*")) {
            ctx.addIssue({
                code: "custom",
                path: ["CORS_ORIGINS"],
                message: "Wildcard '*' is not allowed in CORS_ORIGINS when credentials are enabled"
            });
        }

        if (data.CORS_ORIGINS.length === 0) {
            ctx.addIssue({
                code: "custom",
                path: ["CORS_ORIGINS"],
                message: "At least one origin must be specified in CORS_ORIGINS"
            });
        }
    });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
    console.error("Invalid environment variables:");
    console.error(parsed.error.flatten().fieldErrors);
    process.exit(1);
}

export const env = {
    ...parsed.data,
    PAYMENT_WEBHOOK_SECRET:
        parsed.data.PAYMENT_WEBHOOK_SECRET ?? "dev-only-insecure-webhook-secret-change-me",
    ENABLE_MOCK_PAYMENTS:
        parsed.data.NODE_ENV === "production"
            ? false
            : (parsed.data.ENABLE_MOCK_PAYMENTS ?? true),
    ENABLE_EVAL_HOOKS: parsed.data.ENABLE_EVAL_HOOKS ?? false,
    RUN_WORKERS: parsed.data.RUN_WORKERS ?? false,
    AI_ENABLED:
        parsed.data.AI_ENABLED ??
        Boolean(parsed.data.AZURE_PROJECT_BASEURL && parsed.data.AZURE_MODEL_DEPLOYMENT)
};
