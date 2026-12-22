import { rateLimit } from "express-rate-limit";

export const globalLimiter = rateLimit({
    // 300 requests per 15 minutes per client IP by default.
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many requests. Please try again later.",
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
