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
        COOKIE_DOMAIN: z.string().optional()
    })
    .superRefine((data, ctx) => {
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

export const env = parsed.data;
