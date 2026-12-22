import jwt, { JwtPayload } from "jsonwebtoken";
import { createHash, randomUUID } from "node:crypto";
import { env } from "../config/env.js";
import type { Role } from "../generated/prisma/enums.js";
import { AppError } from "../shared/errors/app-error.js";

const JWT_ALGORITHM = "HS256" as const;

export interface AccessTokenPayload {
    sub: string;
    role: Role;
    sid: string;
    jti: string;
    type: "access";
    iss: string;
    aud: string;
    iat: number;
    exp: number;
}

export interface RefreshTokenPayload {
    sub: string;
    sid: string;
    jti: string;
    familyId: string;
    type: "refresh";
    iss: string;
    aud: string;
    iat: number;
    exp: number;
}

export interface SignedTokenResult {
    token: string;
    jti: string;
    sid: string;
    expiresInSeconds: number;
    expiresAt: Date;
}

export interface SignedRefreshTokenResult extends SignedTokenResult {
    familyId: string;
}

const DURATION_UNITS: Record<string, number> = {
    s: 1,
    m: 60,
    h: 60 * 60,
    d: 60 * 60 * 24
};

export function parseDurationToSeconds(duration: string): number {
    const trimmed = duration.trim();
    const match = /^(\d+)([smhd])$/.exec(trimmed);

    if (!match) {
        throw new Error(
            `Invalid duration format "${duration}". Expected e.g. "15m", "7d", "3600s".`
        );
    }

    const amount = Number(match[1]);
    const unit = match[2];

    if (!Number.isSafeInteger(amount) || amount <= 0) {
        throw new Error(`Invalid duration amount in "${duration}".`);
    }

    return amount * DURATION_UNITS[unit];
}

export function hashToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}

function isValidString(value: unknown): value is string {
    return typeof value === "string" && value.length > 0;
}

function isValidNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

function getAudienceMatches(aud: unknown): boolean {
    if (typeof aud === "string") {
        return aud === env.JWT_AUDIENCE;
    }
    if (Array.isArray(aud)) {
        return aud.includes(env.JWT_AUDIENCE);
    }
    return false;
}

export function signAccessToken(input: {
    sub: string;
    role: Role;
    sid: string;
    jti?: string;
    expiresIn?: string;
}): SignedTokenResult {
    const jti = input.jti ?? randomUUID();
    const expiresInSeconds = parseDurationToSeconds(
        input.expiresIn ?? env.JWT_ACCESS_EXPIRES_IN
    );

    const token = jwt.sign(
        {
            role: input.role,
            sid: input.sid,
            type: "access"
        },
        env.JWT_ACCESS_SECRET,
        {
            algorithm: JWT_ALGORITHM,
            subject: input.sub,
            jwtid: jti,
            issuer: env.JWT_ISSUER,
            audience: env.JWT_AUDIENCE,
            expiresIn: expiresInSeconds
        }
    );

    return {
        token,
        jti,
        sid: input.sid,
        expiresInSeconds,
        expiresAt: new Date(Date.now() + expiresInSeconds * 1000)
    };
}

export function signRefreshToken(input: {
    sub: string;
    sid: string;
    familyId: string;
    jti?: string;
    expiresIn?: string;
}): SignedRefreshTokenResult {
    const jti = input.jti ?? randomUUID();
    const expiresInSeconds = parseDurationToSeconds(
        input.expiresIn ?? env.JWT_REFRESH_EXPIRES_IN
    );

    const token = jwt.sign(
        {
            sid: input.sid,
            familyId: input.familyId,
            type: "refresh"
        },
        env.JWT_REFRESH_SECRET,
        {
            algorithm: JWT_ALGORITHM,
            subject: input.sub,
            jwtid: jti,
            issuer: env.JWT_ISSUER,
            audience: env.JWT_AUDIENCE,
            expiresIn: expiresInSeconds
        }
    );

    return {
        token,
        jti,
        sid: input.sid,
        familyId: input.familyId,
        expiresInSeconds,
        expiresAt: new Date(Date.now() + expiresInSeconds * 1000)
    };
}

function verifyJwtStrict(
    token: string,
    secret: string,
    expiredCode: string,
    invalidCode: string,
    expiredMessage: string,
    invalidMessage: string
): JwtPayload {
    try {
        const decoded = jwt.verify(token, secret, {
            algorithms: [JWT_ALGORITHM],
            issuer: env.JWT_ISSUER,
            audience: env.JWT_AUDIENCE
        });

        if (typeof decoded !== "object" || decoded === null) {
            throw new AppError(401, invalidMessage, invalidCode);
        }

        if (
            !isValidString(decoded.sub) ||
            !isValidString(decoded.jti) ||
            !isValidString(decoded.iss) ||
            !getAudienceMatches(decoded.aud) ||
            !isValidNumber(decoded.iat) ||
            !isValidNumber(decoded.exp)
        ) {
            throw new AppError(401, invalidMessage, invalidCode);
        }

        return decoded;
    } catch (error) {
        if (error instanceof AppError) {
            throw error;
        }
        if (error instanceof jwt.TokenExpiredError) {
            throw new AppError(401, expiredMessage, expiredCode);
        }
        throw new AppError(401, invalidMessage, invalidCode);
    }
}

export function verifyAccessToken(token: string): AccessTokenPayload {
    const decoded = verifyJwtStrict(
        token,
        env.JWT_ACCESS_SECRET,
        "TOKEN_EXPIRED",
        "INVALID_TOKEN",
        "Access token has expired",
        "Invalid access token"
    );

    if (
        decoded.type !== "access" ||
        !isValidString(decoded.sid) ||
        !isValidString(decoded.role)
    ) {
        throw new AppError(401, "Invalid access token", "INVALID_TOKEN");
    }

    return {
        sub: decoded.sub!,
        role: decoded.role as Role,
        sid: decoded.sid,
        jti: decoded.jti!,
        type: "access",
        iss: decoded.iss!,
        aud: env.JWT_AUDIENCE,
        iat: decoded.iat!,
        exp: decoded.exp!
    };
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
    const decoded = verifyJwtStrict(
        token,
        env.JWT_REFRESH_SECRET,
        "REFRESH_TOKEN_EXPIRED",
        "INVALID_REFRESH_TOKEN",
        "Refresh token has expired",
        "Invalid refresh token"
    );

    if (
        decoded.type !== "refresh" ||
        !isValidString(decoded.sid) ||
        !isValidString(decoded.familyId)
    ) {
        throw new AppError(401, "Invalid refresh token", "INVALID_REFRESH_TOKEN");
    }

    return {
        sub: decoded.sub!,
        sid: decoded.sid,
        jti: decoded.jti!,
        familyId: decoded.familyId,
        type: "refresh",
        iss: decoded.iss!,
        aud: env.JWT_AUDIENCE,
        iat: decoded.iat!,
        exp: decoded.exp!
    };
}

export function getRemainingTtlSeconds(expEpochSeconds: number): number {
    return Math.max(0, Math.ceil(expEpochSeconds - Date.now() / 1000));
}
