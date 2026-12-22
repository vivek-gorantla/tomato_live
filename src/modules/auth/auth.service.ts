import { randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.js";
import { RevocationReason, Role, UserStatus } from "../../generated/prisma/enums.js";
import { prisma } from "../../config/database.js";
import { redis } from "../../config/redis.js";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import { AppError } from "../../shared/errors/app-error.js";
import { hashPassword, verifyPasswordOrDummy } from "../../lib/password.js";
import {
    getRemainingTtlSeconds,
    hashToken,
    parseDurationToSeconds,
    signAccessToken,
    signRefreshToken,
    verifyRefreshToken
} from "../../lib/jwt.js";
import {
    AUTH_ERROR_CODES,
    PUBLIC_USER_SELECT,
    REDIS_KEYS,
    REFRESH_GRACE_TTL_SECONDS,
    REFRESH_LOCK_TTL_MS
} from "./auth.constants.js";
import type {
    AuthResult,
    LoginInput,
    LogoutInput,
    PublicUser,
    RegisterInput,
    RequestMeta
} from "./auth.types.js";

const RELEASE_LOCK_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
else
    return 0
end
`;

function getAccessTokenTtlSeconds(): number {
    return parseDurationToSeconds(env.JWT_ACCESS_EXPIRES_IN);
}

function assertUserCanAuthenticate(user: { id: string; status: UserStatus }): void {
    switch (user.status) {
        case UserStatus.ACTIVE:
            return;
        case UserStatus.SUSPENDED:
            logger.warn({ userId: user.id }, "Security event: suspended account auth attempt");
            throw new AppError(
                403,
                "Account has been suspended",
                AUTH_ERROR_CODES.ACCOUNT_SUSPENDED
            );
        case UserStatus.INACTIVE:
            logger.warn({ userId: user.id }, "Security event: inactive account auth attempt");
            throw new AppError(
                403,
                "Account is inactive",
                AUTH_ERROR_CODES.ACCOUNT_INACTIVE
            );
        case UserStatus.PENDING_VERIFICATION:
            throw new AppError(
                403,
                "Account verification is pending",
                AUTH_ERROR_CODES.ACCOUNT_PENDING_VERIFICATION
            );
    }
}

async function markSessionsRevokedInRedis(sessionIds: string[]): Promise<void> {
    if (sessionIds.length === 0) return;

    const ttlSeconds = getAccessTokenTtlSeconds();
    const pipeline = redis.pipeline();

    for (const sid of sessionIds) {
        pipeline.set(REDIS_KEYS.revokedSession(sid), "1", "EX", ttlSeconds);
    }

    try {
        await pipeline.exec();
    } catch (error) {
        logger.error(
            { err: error, sessionCount: sessionIds.length },
            "Security event: failed to write session revocations to Redis"
        );
    }
}

async function acquireRefreshLock(tokenHash: string): Promise<string | null> {
    const lockKey = REDIS_KEYS.refreshLock(tokenHash);
    const lockOwner = randomUUID();

    try {
        const result = await redis.set(
            lockKey,
            lockOwner,
            "PX",
            REFRESH_LOCK_TTL_MS,
            "NX"
        );
        return result === "OK" ? lockOwner : null;
    } catch (error) {
        logger.error(
            { err: error },
            "Security event: Redis lock acquisition failed during token refresh (failing closed)"
        );
        throw new AppError(
            503,
            "Authentication service temporarily unavailable",
            AUTH_ERROR_CODES.SERVICE_UNAVAILABLE
        );
    }
}

async function releaseRefreshLock(tokenHash: string, lockOwner: string): Promise<void> {
    const lockKey = REDIS_KEYS.refreshLock(tokenHash);
    try {
        await redis.eval(RELEASE_LOCK_SCRIPT, 1, lockKey, lockOwner);
    } catch (error) {
        logger.warn({ err: error }, "Failed to release refresh lock in Redis");
    }
}

async function isWithinRefreshGraceWindow(tokenHash: string): Promise<boolean> {
    try {
        const exists = await redis.exists(REDIS_KEYS.refreshGrace(tokenHash));
        return exists === 1;
    } catch (error) {
        logger.error(
            { err: error },
            "Security event: Redis grace check failed during token refresh (failing closed)"
        );
        throw new AppError(
            503,
            "Authentication service temporarily unavailable",
            AUTH_ERROR_CODES.SERVICE_UNAVAILABLE
        );
    }
}

async function setRefreshGraceWindow(tokenHash: string): Promise<void> {
    try {
        await redis.set(
            REDIS_KEYS.refreshGrace(tokenHash),
            "1",
            "EX",
            REFRESH_GRACE_TTL_SECONDS
        );
    } catch (error) {
        logger.warn({ err: error }, "Failed to set refresh grace marker in Redis");
    }
}

async function revokeTokenFamily(
    familyId: string,
    reason: RevocationReason
): Promise<string[]> {
    const activeSessions = await prisma.$transaction(async (tx) => {
        const sessions = await tx.refreshSession.findMany({
            where: {
                familyId,
                revokedAt: null
            },
            select: { id: true }
        });

        await tx.refreshSession.updateMany({
            where: {
                familyId,
                revokedAt: null
            },
            data: {
                revokedAt: new Date(),
                revocationReason: reason
            }
        });

        return sessions.map((s) => s.id);
    });

    await markSessionsRevokedInRedis(activeSessions);
    return activeSessions;
}

function toPublicUser(user: PublicUser): PublicUser {
    return {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        status: user.status,
        emailVerifiedAt: user.emailVerifiedAt,
        lastLoginAt: user.lastLoginAt,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt
    };
}

export async function registerUser(
    input: RegisterInput,
    meta: RequestMeta
): Promise<AuthResult> {
    const email = input.email.trim().toLowerCase();
    const passwordHash = await hashPassword(input.password);

    const sessionId = randomUUID();
    const familyId = randomUUID();

    try {
        const { user, access, refresh } = await prisma.$transaction(async (tx) => {
            const createdUser = await tx.user.create({
                data: {
                    name: input.name.trim(),
                    email,
                    passwordHash,
                    phone: input.phone ?? null,
                    // Public self-registration is strictly restricted to CUSTOMER.
                    role: Role.CUSTOMER,
                    status: UserStatus.ACTIVE,
                    lastLoginAt: new Date()
                },
                select: PUBLIC_USER_SELECT
            });

            const access = signAccessToken({
                sub: createdUser.id,
                role: createdUser.role,
                sid: sessionId
            });

            const refresh = signRefreshToken({
                sub: createdUser.id,
                sid: sessionId,
                familyId
            });

            await tx.refreshSession.create({
                data: {
                    id: sessionId,
                    userId: createdUser.id,
                    tokenHash: hashToken(refresh.token),
                    familyId,
                    expiresAt: refresh.expiresAt,
                    ipAddress: meta.ipAddress ?? null,
                    userAgent: meta.userAgent ?? null
                }
            });

            return { user: createdUser, access, refresh };
        });

        logger.info({ userId: user.id, role: user.role }, "User registered");

        return {
            user: toPublicUser(user),
            tokens: {
                accessToken: access.token,
                accessTokenExpiresIn: access.expiresInSeconds,
                refreshToken: refresh.token,
                refreshTokenExpiresAt: refresh.expiresAt
            }
        };
    } catch (error) {
        if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === "P2002"
        ) {
            logger.info({ ipAddress: meta.ipAddress }, "Security event: duplicate registration attempt");
            throw new AppError(
                409,
                "An account with this email already exists",
                AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS
            );
        }
        throw error;
    }
}

export async function loginUser(
    input: LoginInput,
    meta: RequestMeta
): Promise<AuthResult> {
    const email = input.email.trim().toLowerCase();

    const user = await prisma.user.findUnique({
        where: { email },
        select: {
            ...PUBLIC_USER_SELECT,
            passwordHash: true
        }
    });

    const isPasswordValid = await verifyPasswordOrDummy(
        input.password,
        user?.passwordHash ?? null
    );

    if (!user || !isPasswordValid) {
        logger.warn(
            { ipAddress: meta.ipAddress, userAgent: meta.userAgent },
            "Security event: failed login attempt"
        );
        throw new AppError(
            401,
            "Invalid email or password",
            AUTH_ERROR_CODES.INVALID_CREDENTIALS
        );
    }

    assertUserCanAuthenticate(user);

    const sessionId = randomUUID();
    const familyId = randomUUID();

    const access = signAccessToken({
        sub: user.id,
        role: user.role,
        sid: sessionId
    });

    const refresh = signRefreshToken({
        sub: user.id,
        sid: sessionId,
        familyId
    });

    const updatedUser = await prisma.$transaction(async (tx) => {
        const updated = await tx.user.update({
            where: { id: user.id },
            data: { lastLoginAt: new Date() },
            select: PUBLIC_USER_SELECT
        });

        await tx.refreshSession.create({
            data: {
                id: sessionId,
                userId: user.id,
                tokenHash: hashToken(refresh.token),
                familyId,
                expiresAt: refresh.expiresAt,
                ipAddress: meta.ipAddress ?? null,
                userAgent: meta.userAgent ?? null
            }
        });

        return updated;
    });

    logger.info({ userId: updatedUser.id, sessionId }, "User logged in");

    return {
        user: toPublicUser(updatedUser),
        tokens: {
            accessToken: access.token,
            accessTokenExpiresIn: access.expiresInSeconds,
            refreshToken: refresh.token,
            refreshTokenExpiresAt: refresh.expiresAt
        }
    };
}

export async function refreshAuthTokens(
    rawRefreshToken: string | undefined,
    meta: RequestMeta
): Promise<AuthResult> {
    if (!rawRefreshToken) {
        throw new AppError(
            401,
            "Refresh token is required",
            AUTH_ERROR_CODES.MISSING_REFRESH_TOKEN
        );
    }

    const payload = verifyRefreshToken(rawRefreshToken);
    const tokenHash = hashToken(rawRefreshToken);

    const lockOwner = await acquireRefreshLock(tokenHash);
    if (!lockOwner) {
        logger.info(
            { sid: payload.sid, familyId: payload.familyId, ipAddress: meta.ipAddress },
            "Concurrent refresh request blocked by Redis lock"
        );
        throw new AppError(
            409,
            "Token refresh already in progress. Please retry.",
            AUTH_ERROR_CODES.REFRESH_CONFLICT
        );
    }

    try {
        const existingSession = await prisma.refreshSession.findUnique({
            where: { tokenHash },
            include: {
                user: {
                    select: PUBLIC_USER_SELECT
                }
            }
        });

        if (!existingSession) {
            logger.warn(
                { sid: payload.sid, familyId: payload.familyId, ipAddress: meta.ipAddress },
                "Security event: valid-signature refresh token not found in database"
            );
            throw new AppError(
                401,
                "Invalid refresh token",
                AUTH_ERROR_CODES.INVALID_REFRESH_TOKEN
            );
        }

        // Verify token claims match stored database session.
        if (
            existingSession.id !== payload.sid ||
            existingSession.userId !== payload.sub ||
            existingSession.familyId !== payload.familyId
        ) {
            logger.warn(
                {
                    sessionId: existingSession.id,
                    tokenSid: payload.sid,
                    ipAddress: meta.ipAddress
                },
                "Security event: refresh token claims mismatch stored session"
            );
            throw new AppError(
                401,
                "Invalid refresh token",
                AUTH_ERROR_CODES.INVALID_REFRESH_TOKEN
            );
        }

        if (existingSession.revokedAt !== null) {
            // Allow a short grace period for legitimate concurrent browser refreshes
            // without classifying them as theft or replaying any old token.
            if (existingSession.revocationReason === RevocationReason.ROTATED) {
                const inGrace = await isWithinRefreshGraceWindow(tokenHash);
                if (inGrace) {
                    logger.info(
                        {
                            userId: existingSession.userId,
                            sessionId: existingSession.id,
                            familyId: existingSession.familyId
                        },
                        "Concurrent refresh within grace window"
                    );
                    throw new AppError(
                        409,
                        "Refresh token was just rotated. Please retry.",
                        AUTH_ERROR_CODES.REFRESH_CONFLICT
                    );
                }
            }

            logger.error(
                {
                    userId: existingSession.userId,
                    sessionId: existingSession.id,
                    familyId: existingSession.familyId,
                    revocationReason: existingSession.revocationReason,
                    ipAddress: meta.ipAddress
                },
                "Security event: refresh token reuse detected; revoking entire token family"
            );

            await revokeTokenFamily(
                existingSession.familyId,
                RevocationReason.REUSE_DETECTED
            );

            throw new AppError(
                401,
                "Refresh token reuse detected. Please log in again.",
                AUTH_ERROR_CODES.TOKEN_REUSE_DETECTED
            );
        }

        if (existingSession.expiresAt <= new Date()) {
            throw new AppError(
                401,
                "Refresh token has expired",
                AUTH_ERROR_CODES.REFRESH_TOKEN_EXPIRED
            );
        }

        if (existingSession.user.status !== UserStatus.ACTIVE) {
            await revokeTokenFamily(
                existingSession.familyId,
                RevocationReason.ACCOUNT_SUSPENDED
            );
            assertUserCanAuthenticate(existingSession.user);
        }

        const newSessionId = randomUUID();
        const access = signAccessToken({
            sub: existingSession.user.id,
            role: existingSession.user.role,
            sid: newSessionId
        });

        const refresh = signRefreshToken({
            sub: existingSession.user.id,
            sid: newSessionId,
            familyId: existingSession.familyId
        });

        await prisma.$transaction(async (tx) => {
            const rotated = await tx.refreshSession.updateMany({
                where: {
                    id: existingSession.id,
                    revokedAt: null,
                    expiresAt: { gt: new Date() }
                },
                data: {
                    revokedAt: new Date(),
                    revocationReason: RevocationReason.ROTATED
                }
            });

            if (rotated.count !== 1) {
                throw new AppError(
                    409,
                    "Refresh request conflicted. Please retry.",
                    AUTH_ERROR_CODES.REFRESH_CONFLICT
                );
            }

            await tx.refreshSession.create({
                data: {
                    id: newSessionId,
                    userId: existingSession.user.id,
                    tokenHash: hashToken(refresh.token),
                    familyId: existingSession.familyId,
                    expiresAt: refresh.expiresAt,
                    ipAddress: meta.ipAddress ?? null,
                    userAgent: meta.userAgent ?? null
                }
            });

            await tx.refreshSession.update({
                where: { id: existingSession.id },
                data: { replacedById: newSessionId }
            });
        });

        await setRefreshGraceWindow(tokenHash);

        return {
            user: toPublicUser(existingSession.user),
            tokens: {
                accessToken: access.token,
                accessTokenExpiresIn: access.expiresInSeconds,
                refreshToken: refresh.token,
                refreshTokenExpiresAt: refresh.expiresAt
            }
        };
    } finally {
        await releaseRefreshLock(tokenHash, lockOwner);
    }
}

export async function logoutSession(input: LogoutInput): Promise<void> {
    const revocations: Array<{ key: string; ttl: number }> = [];

    if (input.refreshToken) {
        const tokenHash = hashToken(input.refreshToken);
        const session = await prisma.refreshSession.findUnique({
            where: { tokenHash },
            select: { id: true, revokedAt: true }
        });

        if (session) {
            if (session.revokedAt === null) {
                await prisma.refreshSession.updateMany({
                    where: {
                        id: session.id,
                        revokedAt: null
                    },
                    data: {
                        revokedAt: new Date(),
                        revocationReason: RevocationReason.LOGOUT
                    }
                });
            }

            revocations.push({
                key: REDIS_KEYS.revokedSession(session.id),
                ttl: getAccessTokenTtlSeconds()
            });
        }
    }

    if (input.accessToken) {
        const remainingTtl = getRemainingTtlSeconds(input.accessToken.exp);
        if (remainingTtl > 0) {
            revocations.push({
                key: REDIS_KEYS.revokedSession(input.accessToken.sid),
                ttl: remainingTtl
            });
            revocations.push({
                key: REDIS_KEYS.revokedJti(input.accessToken.jti),
                ttl: remainingTtl
            });
        }
    }

    if (revocations.length > 0) {
        const pipeline = redis.pipeline();
        for (const item of revocations) {
            pipeline.set(item.key, "1", "EX", item.ttl);
        }

        try {
            await pipeline.exec();
        } catch (error) {
            logger.error(
                { err: error },
                "Security event: failed to record logout revocations in Redis"
            );
        }
    }
}

export async function getCurrentUser(userId: string): Promise<PublicUser> {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: PUBLIC_USER_SELECT
    });

    if (!user) {
        throw new AppError(404, "User not found", AUTH_ERROR_CODES.USER_NOT_FOUND);
    }

    assertUserCanAuthenticate(user);
    return toPublicUser(user);
}
