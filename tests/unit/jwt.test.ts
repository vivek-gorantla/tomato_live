import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import {
    hashToken,
    parseDurationToSeconds,
    signAccessToken,
    signRefreshToken,
    verifyAccessToken,
    verifyRefreshToken
} from "../../src/lib/jwt.js";
import { env } from "../../src/config/env.js";
import { Role } from "../../src/generated/prisma/enums.js";

describe("JWT utilities", () => {
    it("parses supported duration strings", () => {
        expect(parseDurationToSeconds("30s")).toBe(30);
        expect(parseDurationToSeconds("15m")).toBe(900);
        expect(parseDurationToSeconds("2h")).toBe(7200);
        expect(parseDurationToSeconds("7d")).toBe(604800);
        expect(() => parseDurationToSeconds("15")).toThrow();
        expect(() => parseDurationToSeconds("0m")).toThrow();
    });

    it("hashes tokens deterministically with SHA-256", () => {
        const a = hashToken("sample-token");
        const b = hashToken("sample-token");
        const c = hashToken("different-token");

        expect(a).toHaveLength(64);
        expect(a).toBe(b);
        expect(a).not.toBe(c);
    });

    it("signs and verifies access tokens with strict claims", () => {
        const userId = randomUUID();
        const sid = randomUUID();
        const signed = signAccessToken({ sub: userId, role: Role.CUSTOMER, sid });
        const payload = verifyAccessToken(signed.token);

        expect(payload.sub).toBe(userId);
        expect(payload.role).toBe(Role.CUSTOMER);
        expect(payload.sid).toBe(sid);
        expect(payload.jti).toBe(signed.jti);
        expect(payload.type).toBe("access");
        expect(payload.iss).toBe(env.JWT_ISSUER);
        expect(payload.aud).toBe(env.JWT_AUDIENCE);
    });

    it("signs and verifies refresh tokens with familyId", () => {
        const userId = randomUUID();
        const sid = randomUUID();
        const familyId = randomUUID();
        const signed = signRefreshToken({ sub: userId, sid, familyId });
        const payload = verifyRefreshToken(signed.token);

        expect(payload.sub).toBe(userId);
        expect(payload.sid).toBe(sid);
        expect(payload.familyId).toBe(familyId);
        expect(payload.type).toBe("refresh");
    });

    it("prevents token type confusion between access and refresh tokens", () => {
        const access = signAccessToken({
            sub: randomUUID(),
            role: Role.CUSTOMER,
            sid: randomUUID()
        });
        const refresh = signRefreshToken({
            sub: randomUUID(),
            sid: randomUUID(),
            familyId: randomUUID()
        });

        expect(() => verifyRefreshToken(access.token)).toThrow();
        expect(() => verifyAccessToken(refresh.token)).toThrow();
    });

    it("rejects tokens signed with wrong secret, issuer, or audience", () => {
        const wrongSecret = jwt.sign(
            { role: Role.CUSTOMER, sid: randomUUID(), type: "access" },
            "completely-different-secret-that-is-not-configured",
            {
                algorithm: "HS256",
                subject: randomUUID(),
                jwtid: randomUUID(),
                issuer: env.JWT_ISSUER,
                audience: env.JWT_AUDIENCE,
                expiresIn: 60
            }
        );

        const wrongIssuer = jwt.sign(
            { role: Role.CUSTOMER, sid: randomUUID(), type: "access" },
            env.JWT_ACCESS_SECRET,
            {
                algorithm: "HS256",
                subject: randomUUID(),
                jwtid: randomUUID(),
                issuer: "wrong-issuer",
                audience: env.JWT_AUDIENCE,
                expiresIn: 60
            }
        );

        const wrongAudience = jwt.sign(
            { role: Role.CUSTOMER, sid: randomUUID(), type: "access" },
            env.JWT_ACCESS_SECRET,
            {
                algorithm: "HS256",
                subject: randomUUID(),
                jwtid: randomUUID(),
                issuer: env.JWT_ISSUER,
                audience: "wrong-audience",
                expiresIn: 60
            }
        );

        expect(() => verifyAccessToken(wrongSecret)).toThrow();
        expect(() => verifyAccessToken(wrongIssuer)).toThrow();
        expect(() => verifyAccessToken(wrongAudience)).toThrow();
    });

    it("returns TOKEN_EXPIRED for expired access tokens", () => {
        const expired = jwt.sign(
            { role: Role.CUSTOMER, sid: randomUUID(), type: "access" },
            env.JWT_ACCESS_SECRET,
            {
                algorithm: "HS256",
                subject: randomUUID(),
                jwtid: randomUUID(),
                issuer: env.JWT_ISSUER,
                audience: env.JWT_AUDIENCE,
                expiresIn: -10
            }
        );

        expect(() => verifyAccessToken(expired)).toThrow(
            expect.objectContaining({ statusCode: 401, code: "TOKEN_EXPIRED" })
        );
    });
});
