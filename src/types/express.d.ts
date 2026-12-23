import type { AuthenticatedUser } from "../modules/auth/auth.types.js";

declare global {
    namespace Express {
        interface Request {
            user?: AuthenticatedUser;
        }
        interface Locals {
            params?: unknown;
            query?: unknown;
        }
    }
}

export {};
