import { ipKeyGenerator, rateLimit } from "express-rate-limit";

export const globalLimiter = rateLimit({
    // 300 requests per 15 minutes per client IP by default.
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    // Rider GPS ingestion runs every 3-5s and uses its own per-rider limiter.
    // Webhook deliveries and eval actor setup also bypass the IP-wide limiter.
    skip: (req) =>
        (req.method === "PATCH" && req.path === "/v1/riders/location") ||
        (req.method === "POST" && /^\/riders\/[^/]+\/location$/.test(req.path)) ||
        (req.method === "POST" && req.path === "/payments/webhook") ||
        (req.method === "POST" && req.path === "/eval/actors") ||
        (req.method === "POST" &&
            /^\/orders\/?$/.test(req.path) &&
            process.env.ENABLE_EVAL_HOOKS === "true") ||
        (req.method === "POST" &&
            /^\/orders\/[^/]+\/status$/.test(req.path) &&
            process.env.ENABLE_EVAL_HOOKS === "true") ||
        (req.method === "GET" &&
            /^\/orders\/[^/]+(\/track)?$/.test(req.path) &&
            process.env.ENABLE_EVAL_HOOKS === "true") ||
        (req.method === "GET" &&
            /^\/riders\/[^/]+\/offers$/.test(req.path) &&
            process.env.ENABLE_EVAL_HOOKS === "true") ||
        (req.method === "POST" &&
            /^\/riders\/[^/]+\/offers\/[^/]+\/accept$/.test(req.path) &&
            process.env.ENABLE_EVAL_HOOKS === "true"),
    message: {
        success: false,
        message: "Too many requests. Please try again later.",
        code: "RATE_LIMIT_EXCEEDED"
    }
});

export const riderLocationLimiter = rateLimit({
    // 60 location updates per minute per authenticated rider.
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => req.user?.id ?? ipKeyGenerator(req.ip ?? "127.0.0.1"),
    message: {
        success: false,
        message: "Too many location updates. Please try again shortly.",
        code: "RATE_LIMIT_EXCEEDED"
    }
});

export const sseTicketLimiter = rateLimit({
    // 30 stream ticket requests per minute per authenticated user.
    windowMs: 60 * 1000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => req.user?.id ?? ipKeyGenerator(req.ip ?? "127.0.0.1"),
    message: {
        success: false,
        message: "Too many stream ticket requests. Please try again shortly.",
        code: "RATE_LIMIT_EXCEEDED"
    }
});

export const authLimiter = rateLimit({
    // 10 requests per 15 minutes per client IP for login/register.
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many authentication attempts. Please try again later.",
        code: "RATE_LIMIT_EXCEEDED"
    }
});

export const refreshLimiter = rateLimit({
    // 60 requests per 15 minutes per client IP for refresh/logout.
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many token refresh requests. Please try again later.",
        code: "RATE_LIMIT_EXCEEDED"
    }
});

export const supportAskLimiter = rateLimit({
    // 15 AI support questions per minute per authenticated customer.
    windowMs: 60 * 1000,
    limit: 15,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => req.user?.id ?? ipKeyGenerator(req.ip ?? "127.0.0.1"),
    message: {
        success: false,
        message: "Too many support requests. Please wait a moment and try again.",
        code: "RATE_LIMIT_EXCEEDED"
    }
});
