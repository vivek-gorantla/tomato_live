import { Router } from "express";
import { validateBody } from "../../shared/utils/validate.js";
import { authLimiter, refreshLimiter } from "../../middleware/rate-limiter.js";
import { verifyOrigin } from "../../middleware/origin-check.js";
import { authenticate } from "../../middleware/authenticate.js";
import { loginSchema, registerSchema } from "./auth.schema.js";
import { login, logout, me, refresh, register } from "./auth.controller.js";

export const authRoutes = Router();

authRoutes.post("/register", authLimiter, validateBody(registerSchema), register);
authRoutes.post("/login", authLimiter, validateBody(loginSchema), login);
authRoutes.post("/refresh", refreshLimiter, verifyOrigin, refresh);
authRoutes.post("/logout", refreshLimiter, verifyOrigin, logout);
authRoutes.get("/me", authenticate, me);
