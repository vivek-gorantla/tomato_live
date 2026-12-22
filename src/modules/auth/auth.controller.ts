import { Request, Response, NextFunction } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { verifyAccessToken } from "../../lib/jwt.js";
import {
    AUTH_ERROR_CODES,
    REFRESH_COOKIE_NAME,
    getClearRefreshCookieOptions,
    getRefreshCookieOptions
} from "./auth.constants.js";
import {
    getCurrentUser,
    loginUser,
    logoutSession,
    refreshAuthTokens,
    registerUser
} from "./auth.service.js";
import type { LoginInput, RegisterInput, RequestMeta } from "./auth.types.js";

function extractRequestMeta(req: Request): RequestMeta {
    return {
        ipAddress: req.ip,
        userAgent: req.get("user-agent")
    };
}

function setRefreshCookie(res: Response, token: string, expiresAt: Date): void {
    const maxAgeMs = Math.max(0, expiresAt.getTime() - Date.now());
    res.cookie(REFRESH_COOKIE_NAME, token, getRefreshCookieOptions(maxAgeMs));
}

function clearRefreshCookie(res: Response): void {
    res.clearCookie(REFRESH_COOKIE_NAME, getClearRefreshCookieOptions());
}

const CLEAR_COOKIE_ERROR_CODES = new Set<string>([
    AUTH_ERROR_CODES.INVALID_REFRESH_TOKEN,
    AUTH_ERROR_CODES.REFRESH_TOKEN_EXPIRED,
    AUTH_ERROR_CODES.TOKEN_REUSE_DETECTED,
    AUTH_ERROR_CODES.ACCOUNT_SUSPENDED,
    AUTH_ERROR_CODES.ACCOUNT_INACTIVE
]);

export async function register(req: Request, res: Response): Promise<void> {
    const result = await registerUser(req.body as RegisterInput, extractRequestMeta(req));

    setRefreshCookie(res, result.tokens.refreshToken, result.tokens.refreshTokenExpiresAt);

    res.status(201).json({
        success: true,
        data: {
            user: result.user,
            accessToken: result.tokens.accessToken,
            expiresIn: result.tokens.accessTokenExpiresIn
        }
    });
}

export async function login(req: Request, res: Response): Promise<void> {
    const result = await loginUser(req.body as LoginInput, extractRequestMeta(req));

    setRefreshCookie(res, result.tokens.refreshToken, result.tokens.refreshTokenExpiresAt);

    res.status(200).json({
        success: true,
        data: {
            user: result.user,
            accessToken: result.tokens.accessToken,
            expiresIn: result.tokens.accessTokenExpiresIn
        }
    });
}

export async function refresh(
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;

    try {
        const result = await refreshAuthTokens(rawRefreshToken, extractRequestMeta(req));

        setRefreshCookie(
            res,
            result.tokens.refreshToken,
            result.tokens.refreshTokenExpiresAt
        );

        res.status(200).json({
            success: true,
            data: {
                user: result.user,
                accessToken: result.tokens.accessToken,
                expiresIn: result.tokens.accessTokenExpiresIn
            }
        });
    } catch (error) {
        // Never wipe the cookie on a 409 conflict so the winning tab's cookie remains valid.
        if (error instanceof AppError && CLEAR_COOKIE_ERROR_CODES.has(error.code)) {
            clearRefreshCookie(res);
        }
        next(error);
    }
}

export async function logout(req: Request, res: Response): Promise<void> {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;

    let accessTokenMeta: { sid: string; jti: string; exp: number } | undefined;
    const authHeader = req.get("authorization");
    if (authHeader) {
        const parts = authHeader.trim().split(/\s+/);
        if (parts.length === 2 && parts[0].toLowerCase() === "bearer" && parts[1]) {
            try {
                const payload = verifyAccessToken(parts[1]);
                accessTokenMeta = {
                    sid: payload.sid,
                    jti: payload.jti,
                    exp: payload.exp
                };
            } catch {
                // Keep logout idempotent even if the caller's access token is expired/invalid.
            }
        }
    }

    await logoutSession({
        refreshToken: rawRefreshToken,
        accessToken: accessTokenMeta
    });

    clearRefreshCookie(res);

    res.status(200).json({
        success: true,
        message: "Logged out successfully"
    });
}

export async function me(req: Request, res: Response): Promise<void> {
    if (!req.user) {
        throw new AppError(401, "Authentication required", AUTH_ERROR_CODES.UNAUTHENTICATED);
    }

    const user = await getCurrentUser(req.user.id);

    res.status(200).json({
        success: true,
        data: { user }
    });
}
