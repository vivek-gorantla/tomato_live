import { jest } from "@jest/globals";
import type { Request, Response } from "express";
import { authorize } from "../../src/middleware/authorize.js";
import { Role } from "../../src/generated/prisma/enums.js";

function mockRes(): Response {
    return {} as Response;
}

describe("authorize middleware (RBAC)", () => {
    it("fails closed with 401 when req.user is missing", () => {
        const middleware = authorize(Role.ADMIN);
        const next = jest.fn();

        middleware({ originalUrl: "/admin" } as Request, mockRes(), next);

        expect(next).toHaveBeenCalledTimes(1);
        expect(next.mock.calls[0][0]).toMatchObject({
            statusCode: 401,
            code: "UNAUTHENTICATED"
        });
    });

    it("rejects unauthorized roles with 403 FORBIDDEN", () => {
        const middleware = authorize(Role.RESTAURANT, Role.ADMIN);
        const next = jest.fn();
        const req = {
            originalUrl: "/restaurants/menu",
            id: "req-1",
            user: {
                id: "u-1",
                role: Role.CUSTOMER,
                sessionId: "s-1",
                jti: "j-1",
                tokenExp: 9999999999
            }
        } as unknown as Request;

        middleware(req, mockRes(), next);

        expect(next).toHaveBeenCalledTimes(1);
        expect(next.mock.calls[0][0]).toMatchObject({
            statusCode: 403,
            code: "FORBIDDEN"
        });
    });

    it("allows requests when req.user.role matches", () => {
        const middleware = authorize(Role.RESTAURANT, Role.ADMIN);
        const next = jest.fn();
        const req = {
            originalUrl: "/restaurants/menu",
            id: "req-2",
            user: {
                id: "u-2",
                role: Role.RESTAURANT,
                sessionId: "s-2",
                jti: "j-2",
                tokenExp: 9999999999
            }
        } as unknown as Request;

        middleware(req, mockRes(), next);

        expect(next).toHaveBeenCalledTimes(1);
        expect(next).toHaveBeenCalledWith();
    });
});
