import { jest } from "@jest/globals";
import request from "supertest";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import app from "../src/app.js";
import { prisma } from "../src/config/database.js";
import { redis } from "../src/config/redis.js";
import { env } from "../src/config/env.js";
import { hashToken } from "../src/lib/jwt.js";
import { REFRESH_COOKIE_NAME, REDIS_KEYS } from "../src/modules/auth/auth.constants.js";
import { RevocationReason, Role, UserStatus } from "../src/generated/prisma/enums.js";

function extractCookieValue(
    setCookieHeader: string | string[] | undefined,
    name: string
): string | undefined {
    const cookies = Array.isArray(setCookieHeader)
        ? setCookieHeader
        : setCookieHeader
          ? [setCookieHeader]
          : [];

    const match = cookies.find((c) => c.startsWith(`${name}=`));
    if (!match) return undefined;
    return match.split(";")[0].slice(name.length + 1);
}

describe("Authentication Module Integration", () => {
    const runId = randomUUID().slice(0, 8);
    const primaryEmail = `auth-test-${runId}@example.com`;
    const adminAttemptEmail = `auth-admin-${runId}@example.com`;
    const suspendedEmail = `auth-suspended-${runId}@example.com`;
    const password = "StrongPassword123";

    const testEmails = [primaryEmail, adminAttemptEmail, suspendedEmail];

    let currentAccessToken = "";
    let currentRefreshCookie = "";
    let initialRefreshCookie = "";
    let primaryUserId = "";

    beforeAll(async () => {
        await prisma.$connect();
        await redis.connect();
    });

    afterAll(async () => {
        const users = await prisma.user.findMany({
            where: { email: { in: testEmails } },
            select: { id: true }
        });

        const userIds = users.map((u) => u.id);
        if (userIds.length > 0) {
            await prisma.refreshSession.deleteMany({
                where: { userId: { in: userIds } }
            });
            await prisma.user.deleteMany({
                where: { id: { in: userIds } }
            });
        }

        const authKeys = await redis.keys("auth:*");
        if (authKeys.length > 0) {
            await redis.del(...authKeys);
        }

        await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    });

    it("registers a new user, hashes password, sets HttpOnly cookie, and hides passwordHash", async () => {
        const res = await request(app).post("/api/v1/auth/register").send({
            name: "Tomato Customer",
            email: primaryEmail.toUpperCase(),
            password
        });

        expect(res.status).toBe(201);
        expect(res.body.success).toBe(true);
        expect(res.body.data.user.email).toBe(primaryEmail);
        expect(res.body.data.user.role).toBe(Role.CUSTOMER);
        expect(res.body.data.user.status).toBe(UserStatus.ACTIVE);
        expect(res.body.data.user.passwordHash).toBeUndefined();
        expect(res.body.data.refreshToken).toBeUndefined();
        expect(typeof res.body.data.accessToken).toBe("string");

        const setCookie = res.headers["set-cookie"];
        expect(setCookie).toBeDefined();
        const rawCookieHeader = Array.isArray(setCookie) ? setCookie.join("; ") : setCookie;
        expect(rawCookieHeader).toContain("HttpOnly");
        expect(rawCookieHeader).toContain("SameSite=Lax");
        expect(rawCookieHeader).toContain("Path=/api/v1/auth");

        currentAccessToken = res.body.data.accessToken;
        primaryUserId = res.body.data.user.id;
        currentRefreshCookie = extractCookieValue(setCookie, REFRESH_COOKIE_NAME) ?? "";
        initialRefreshCookie = currentRefreshCookie;
        expect(currentRefreshCookie.length).toBeGreaterThan(20);
    });

    it("rejects duplicate email registration regardless of casing", async () => {
        const res = await request(app).post("/api/v1/auth/register").send({
            name: "Duplicate User",
            email: `  ${primaryEmail.toUpperCase()}  `,
            password
        });

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("EMAIL_ALREADY_EXISTS");
    });

    it("always forces CUSTOMER role on public registration even if ADMIN is sent", async () => {
        const res = await request(app).post("/api/v1/auth/register").send({
            name: "Sneaky Admin",
            email: adminAttemptEmail,
            password,
            role: Role.ADMIN
        });

        expect(res.status).toBe(201);
        expect(res.body.data.user.role).toBe(Role.CUSTOMER);
    });

    it("rejects untrusted Origin and Referer on cookie-authenticated /refresh (CSRF defense)", async () => {
        const originRes = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Origin", "https://evil.example.com")
            .set("Cookie", `${REFRESH_COOKIE_NAME}=${currentRefreshCookie}`);

        expect(originRes.status).toBe(403);
        expect(originRes.body.code).toBe("CORS_FORBIDDEN");

        const refererRes = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Referer", "https://evil.example.com/attack")
            .set("Cookie", `${REFRESH_COOKIE_NAME}=${currentRefreshCookie}`);

        expect(refererRes.status).toBe(403);
        expect(refererRes.body.code).toBe("INVALID_ORIGIN");
    });

    it("logs in with valid credentials and rotates cookie", async () => {
        const res = await request(app)
            .post("/api/v1/auth/login")
            .send({ email: primaryEmail, password });

        expect(res.status).toBe(200);
        expect(res.body.data.user.id).toBe(primaryUserId);
        expect(res.body.data.user.passwordHash).toBeUndefined();

        currentAccessToken = res.body.data.accessToken;
        currentRefreshCookie = extractCookieValue(res.headers["set-cookie"], REFRESH_COOKIE_NAME) ?? "";
        initialRefreshCookie = currentRefreshCookie;
    });

    it("returns generic 401 for wrong password and unknown email", async () => {
        const wrongPasswordRes = await request(app)
            .post("/api/v1/auth/login")
            .send({ email: primaryEmail, password: "WrongPassword123" });

        const unknownEmailRes = await request(app)
            .post("/api/v1/auth/login")
            .send({ email: `missing-${runId}@example.com`, password });

        expect(wrongPasswordRes.status).toBe(401);
        expect(wrongPasswordRes.body.code).toBe("INVALID_CREDENTIALS");
        expect(unknownEmailRes.status).toBe(401);
        expect(unknownEmailRes.body.code).toBe("INVALID_CREDENTIALS");
    });

    it("returns current user on GET /api/v1/auth/me and rejects invalid/expired tokens", async () => {
        const meRes = await request(app)
            .get("/api/v1/auth/me")
            .set("Authorization", `Bearer ${currentAccessToken}`);

        expect(meRes.status).toBe(200);
        expect(meRes.body.data.user.id).toBe(primaryUserId);
        expect(meRes.body.data.user.passwordHash).toBeUndefined();

        const missingRes = await request(app).get("/api/v1/auth/me");
        expect(missingRes.status).toBe(401);
        expect(missingRes.body.code).toBe("MISSING_TOKEN");

        const refreshAsBearer = await request(app)
            .get("/api/v1/auth/me")
            .set("Authorization", `Bearer ${currentRefreshCookie}`);
        expect(refreshAsBearer.status).toBe(401);
        expect(refreshAsBearer.body.code).toBe("INVALID_TOKEN");

        const expiredToken = jwt.sign(
            { role: Role.CUSTOMER, sid: randomUUID(), type: "access" },
            env.JWT_ACCESS_SECRET,
            {
                algorithm: "HS256",
                subject: primaryUserId,
                jwtid: randomUUID(),
                issuer: env.JWT_ISSUER,
                audience: env.JWT_AUDIENCE,
                expiresIn: -5
            }
        );

        const expiredRes = await request(app)
            .get("/api/v1/auth/me")
            .set("Authorization", `Bearer ${expiredToken}`);
        expect(expiredRes.status).toBe(401);
        expect(expiredRes.body.code).toBe("TOKEN_EXPIRED");
    });

    it("rotates refresh tokens and links replacedById in the same family", async () => {
        const oldHash = hashToken(currentRefreshCookie);
        const res = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Origin", "http://localhost:3000")
            .set("Cookie", `${REFRESH_COOKIE_NAME}=${currentRefreshCookie}`);

        expect(res.status).toBe(200);
        const nextCookie = extractCookieValue(res.headers["set-cookie"], REFRESH_COOKIE_NAME) ?? "";
        expect(nextCookie).not.toBe(currentRefreshCookie);

        const oldSession = await prisma.refreshSession.findUnique({
            where: { tokenHash: oldHash }
        });
        const newSession = await prisma.refreshSession.findUnique({
            where: { tokenHash: hashToken(nextCookie) }
        });

        expect(oldSession?.revokedAt).not.toBeNull();
        expect(oldSession?.revocationReason).toBe(RevocationReason.ROTATED);
        expect(oldSession?.replacedById).toBe(newSession?.id);
        expect(newSession?.familyId).toBe(oldSession?.familyId);

        currentAccessToken = res.body.data.accessToken;
        currentRefreshCookie = nextCookie;
    });

    it("handles concurrent refresh requests cleanly without false-positive theft revocation", async () => {
        const cookieToRace = currentRefreshCookie;
        const [first, second] = await Promise.all([
            request(app)
                .post("/api/v1/auth/refresh")
                .set("Cookie", `${REFRESH_COOKIE_NAME}=${cookieToRace}`),
            request(app)
                .post("/api/v1/auth/refresh")
                .set("Cookie", `${REFRESH_COOKIE_NAME}=${cookieToRace}`)
        ]);

        const statuses = [first.status, second.status].sort();
        expect(statuses).toEqual([200, 409]);

        const winner = first.status === 200 ? first : second;
        currentAccessToken = winner.body.data.accessToken;
        currentRefreshCookie =
            extractCookieValue(winner.headers["set-cookie"], REFRESH_COOKIE_NAME) ?? "";
    });

    it("detects refresh token reuse after grace window and revokes the entire family", async () => {
        // Simulate expiry of the short grace marker so replay is treated as theft.
        await redis.del(REDIS_KEYS.refreshGrace(hashToken(initialRefreshCookie)));

        const reuseRes = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Cookie", `${REFRESH_COOKIE_NAME}=${initialRefreshCookie}`);

        expect(reuseRes.status).toBe(401);
        expect(reuseRes.body.code).toBe("TOKEN_REUSE_DETECTED");

        // The latest valid cookie in the same family must now also be revoked.
        const latestRes = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Cookie", `${REFRESH_COOKIE_NAME}=${currentRefreshCookie}`);

        expect(latestRes.status).toBe(401);
        expect(latestRes.body.code).toBe("TOKEN_REUSE_DETECTED");
    });

    it("logs out idempotently and revokes both refresh session and access token", async () => {
        const loginRes = await request(app)
            .post("/api/v1/auth/login")
            .send({ email: primaryEmail, password });

        expect(loginRes.status).toBe(200);
        const accessToken = loginRes.body.data.accessToken as string;
        const refreshCookie =
            extractCookieValue(loginRes.headers["set-cookie"], REFRESH_COOKIE_NAME) ?? "";

        const logoutRes = await request(app)
            .post("/api/v1/auth/logout")
            .set("Authorization", `Bearer ${accessToken}`)
            .set("Cookie", `${REFRESH_COOKIE_NAME}=${refreshCookie}`);

        expect(logoutRes.status).toBe(200);

        const meAfterLogout = await request(app)
            .get("/api/v1/auth/me")
            .set("Authorization", `Bearer ${accessToken}`);
        expect(meAfterLogout.status).toBe(401);
        expect(meAfterLogout.body.code).toBe("TOKEN_REVOKED");

        const refreshAfterLogout = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Cookie", `${REFRESH_COOKIE_NAME}=${refreshCookie}`);
        expect(refreshAfterLogout.status).toBe(401);
    });

    it("blocks suspended users from logging in", async () => {
        const registerRes = await request(app).post("/api/v1/auth/register").send({
            name: "Suspended User",
            email: suspendedEmail,
            password
        });
        expect(registerRes.status).toBe(201);

        await prisma.user.update({
            where: { email: suspendedEmail },
            data: { status: UserStatus.SUSPENDED }
        });

        const loginRes = await request(app)
            .post("/api/v1/auth/login")
            .send({ email: suspendedEmail, password });

        expect(loginRes.status).toBe(403);
        expect(loginRes.body.code).toBe("ACCOUNT_SUSPENDED");
    });

    it("fails closed with 503 when Redis revocation check throws", async () => {
        const loginRes = await request(app)
            .post("/api/v1/auth/login")
            .send({ email: adminAttemptEmail, password });

        expect(loginRes.status).toBe(200);
        const accessToken = loginRes.body.data.accessToken as string;

        const mgetSpy = jest
            .spyOn(redis, "mget")
            .mockRejectedValueOnce(new Error("Redis unreachable"));

        const meRes = await request(app)
            .get("/api/v1/auth/me")
            .set("Authorization", `Bearer ${accessToken}`);

        expect(meRes.status).toBe(503);
        expect(meRes.body.code).toBe("SERVICE_UNAVAILABLE");

        mgetSpy.mockRestore();
    });

    it("enforces auth rate limiting after 10 attempts", async () => {
        const limitedRes = await request(app)
            .post("/api/v1/auth/login")
            .send({ email: `rate-${runId}@example.com`, password });

        expect(limitedRes.status).toBe(429);
        expect(limitedRes.body.code).toBe("RATE_LIMIT_EXCEEDED");
    });
});
