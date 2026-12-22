import type { Role, UserStatus } from "../../generated/prisma/enums.js";

export interface PublicUser {
    id: string;
    name: string;
    email: string;
    phone: string | null;
    role: Role;
    status: UserStatus;
    emailVerifiedAt: Date | null;
    lastLoginAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
}

export interface AuthenticatedUser {
    id: string;
    role: Role;
    sessionId: string;
    jti: string;
    tokenExp: number;
}

export interface RequestMeta {
    ipAddress?: string;
    userAgent?: string;
}

export interface IssuedTokens {
    accessToken: string;
    accessTokenExpiresIn: number;
    refreshToken: string;
    refreshTokenExpiresAt: Date;
}

export interface AuthResult {
    user: PublicUser;
    tokens: IssuedTokens;
}

export interface RegisterInput {
    name: string;
    email: string;
    password: string;
    phone?: string;
}

export interface LoginInput {
    email: string;
    password: string;
}

export interface LogoutInput {
    refreshToken?: string;
    accessToken?: {
        sid: string;
        jti: string;
        exp: number;
    };
}
