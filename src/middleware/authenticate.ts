import { RequestHandler } from "express";
import { redis } from "../config/redis.js";
import { logger } from "../config/logger.js";
import { verifyAccessToken } from "../lib/jwt.js";
import { AppError } from "../shared/errors/app-error.js";
import { AUTH_ERROR_CODES, REDIS_KEYS } from "../modules/auth/auth.constants.js";

function extractBearerToken(authorizationHeader: string | undefined): string | null {
    if (!authorizationHeader) return null;

    const parts = authorizationHeader.trim().split(/\s+/);
    if (parts.length !== 2 || parts[0].toLowerCase() !== "bearer") {
        return null;
    }

    return parts[1] || null;
}

/**
 * Verifies who is making the request (JWT signature, strict claims, and Redis revocation).
 * Fails closed with 503 if Redis revocation status cannot be checked.
 */
export const authenticate: RequestHandler = async (req, _res, next) => {
    const token = extractBearerToken(req.get("authorization"));

    if (!token) {
        return next(
            new AppError(
                401,
                "Authentication token is required",
                AUTH_ERROR_CODES.MISSING_TOKEN
            )
        );
    }

    const payload = verifyAccessToken(token);

    try {
        const [sessionRevoked, jtiRevoked] = await redis.mget(
            REDIS_KEYS.revokedSession(payload.sid),
            REDIS_KEYS.revokedJti(payload.jti)
        );

        if (sessionRevoked || jtiRevoked) {
            logger.warn(
                { userId: payload.sub, sid: payload.sid, requestId: req.id },
                "Security event: rejected revoked access token"
            );
            return next(
                new AppError(
                    401,
                    "Token has been revoked",
                    AUTH_ERROR_CODES.TOKEN_REVOKED
                )
            );
        }
    } catch (error) {
        logger.error(
            { err: error, sid: payload.sid, requestId: req.id },
            "Security event: Redis revocation check failed (failing closed)"
        );
        return next(
            new AppError(
                503,
                "Authentication service temporarily unavailable",
                AUTH_ERROR_CODES.SERVICE_UNAVAILABLE
            )
        );
    }

    req.user = {
        id: payload.sub,
        role: payload.role,
        sessionId: payload.sid,
        jti: payload.jti,
        tokenExp: payload.exp
    };

    next();
};
