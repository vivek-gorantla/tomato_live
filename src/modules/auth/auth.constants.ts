import type { CookieOptions } from "express";
import { env } from "../../config/env.js";

export const REFRESH_COOKIE_NAME = "refresh_token";
export const REFRESH_COOKIE_PATH = "/api/v1/auth";

export const MIN_PASSWORD_LENGTH = 8;
export const REFRESH_LOCK_TTL_MS = 5000;
export const REFRESH_GRACE_TTL_SECONDS = 10;

export function getRefreshCookieOptions(maxAgeMs: number): CookieOptions {
    return {
        httpOnly: true,
        secure: env.NODE_ENV === "production",
        sameSite: "lax",
        path: REFRESH_COOKIE_PATH,
        maxAge: maxAgeMs,
        ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {})
    };
}

export function getClearRefreshCookieOptions(): CookieOptions {
    return {
        httpOnly: true,
        secure: env.NODE_ENV === "production",
        sameSite: "lax",
        path: REFRESH_COOKIE_PATH,
        ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {})
    };
}

export const REDIS_KEYS = {
    revokedSession: (sid: string) => `auth:revoked:session:${sid}`,
    revokedJti: (jti: string) => `auth:revoked:jti:${jti}`,
    refreshLock: (tokenHash: string) => `auth:refresh:lock:${tokenHash}`,
    refreshGrace: (tokenHash: string) => `auth:refresh:grace:${tokenHash}`,
    userRevokedAfter: (userId: string) => `auth:user:revoked_after:${userId}`
} as const;

export const AUTH_ERROR_CODES = {
    EMAIL_ALREADY_EXISTS: "EMAIL_ALREADY_EXISTS",
    INVALID_CREDENTIALS: "INVALID_CREDENTIALS",
    ACCOUNT_INACTIVE: "ACCOUNT_INACTIVE",
    ACCOUNT_SUSPENDED: "ACCOUNT_SUSPENDED",
    ACCOUNT_PENDING_VERIFICATION: "ACCOUNT_PENDING_VERIFICATION",
    MISSING_TOKEN: "MISSING_TOKEN",
    INVALID_TOKEN: "INVALID_TOKEN",
    TOKEN_EXPIRED: "TOKEN_EXPIRED",
    TOKEN_REVOKED: "TOKEN_REVOKED",
    MISSING_REFRESH_TOKEN: "MISSING_REFRESH_TOKEN",
    INVALID_REFRESH_TOKEN: "INVALID_REFRESH_TOKEN",
    REFRESH_TOKEN_EXPIRED: "REFRESH_TOKEN_EXPIRED",
    TOKEN_REUSE_DETECTED: "TOKEN_REUSE_DETECTED",
    REFRESH_CONFLICT: "REFRESH_CONFLICT",
    UNAUTHENTICATED: "UNAUTHENTICATED",
    FORBIDDEN: "FORBIDDEN",
    USER_NOT_FOUND: "USER_NOT_FOUND",
    SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE"
} as const;

export const PUBLIC_USER_SELECT = {
    id: true,
    name: true,
    email: true,
    phone: true,
    role: true,
    status: true,
    emailVerifiedAt: true,
    lastLoginAt: true,
    createdAt: true,
    updatedAt: true
} as const;
