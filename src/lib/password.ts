import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { env } from "../config/env.js";
import { AppError } from "../shared/errors/app-error.js";

export const MAX_PASSWORD_BYTES = 72;

let cachedDummyHash: string | null = null;
let cachedDummyRounds: number | null = null;

async function getDummyHash(): Promise<string> {
    if (cachedDummyHash && cachedDummyRounds === env.BCRYPT_SALT_ROUNDS) {
        return cachedDummyHash;
    }

    const randomSecret = randomBytes(24).toString("base64url");
    cachedDummyHash = await bcrypt.hash(randomSecret, env.BCRYPT_SALT_ROUNDS);
    cachedDummyRounds = env.BCRYPT_SALT_ROUNDS;
    return cachedDummyHash;
}

export function isWithinBcryptLimit(password: string): boolean {
    return Buffer.byteLength(password, "utf8") <= MAX_PASSWORD_BYTES;
}

export async function hashPassword(plain: string): Promise<string> {
    if (!isWithinBcryptLimit(plain)) {
        throw new AppError(
            400,
            `Password must not exceed ${MAX_PASSWORD_BYTES} bytes`,
            "VALIDATION_ERROR"
        );
    }

    return bcrypt.hash(plain, env.BCRYPT_SALT_ROUNDS);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
    if (!isWithinBcryptLimit(plain)) {
        return false;
    }

    return bcrypt.compare(plain, hash);
}

/**
 * Always performs a bcrypt comparison even when the account does not exist,
 * reducing timing differences between unknown-email and wrong-password responses.
 */
export async function verifyPasswordOrDummy(
    plain: string,
    hash: string | null
): Promise<boolean> {
    if (!isWithinBcryptLimit(plain)) {
        return false;
    }

    if (!hash) {
        const dummyHash = await getDummyHash();
        await bcrypt.compare(plain, dummyHash);
        return false;
    }

    return bcrypt.compare(plain, hash);
}
