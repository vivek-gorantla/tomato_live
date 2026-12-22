import { z } from "zod";
import { MAX_PASSWORD_BYTES } from "../../lib/password.js";
import { MIN_PASSWORD_LENGTH } from "./auth.constants.js";

const normalizedEmailSchema = z
    .string()
    .trim()
    .toLowerCase()
    .email("Must be a valid email address")
    .max(254, "Email address is too long");

const passwordPolicySchema = z
    .string()
    .min(
        MIN_PASSWORD_LENGTH,
        `Password must be at least ${MIN_PASSWORD_LENGTH} characters long`
    )
    .refine(
        (value) => Buffer.byteLength(value, "utf8") <= MAX_PASSWORD_BYTES,
        `Password must not exceed ${MAX_PASSWORD_BYTES} bytes`
    )
    .refine(
        (value) => /[a-z]/.test(value),
        "Password must contain at least one lowercase letter"
    )
    .refine(
        (value) => /[A-Z]/.test(value),
        "Password must contain at least one uppercase letter"
    )
    .refine(
        (value) => /\d/.test(value),
        "Password must contain at least one number"
    );

export const registerSchema = z.object({
    name: z
        .string()
        .trim()
        .min(2, "Name must be at least 2 characters long")
        .max(100, "Name must not exceed 100 characters"),
    email: normalizedEmailSchema,
    password: passwordPolicySchema,
    phone: z
        .string()
        .trim()
        .regex(/^\+?[1-9]\d{6,14}$/, "Phone number must be valid (E.164 format)")
        .optional()
});

export const loginSchema = z.object({
    email: normalizedEmailSchema,
    password: z.string().min(1, "Password is required").max(256, "Invalid credentials")
});
