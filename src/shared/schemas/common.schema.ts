import { z } from "zod";

export const uuidSchema = z.string().uuid("Must be a valid UUID");

export const idParamSchema = z.object({
    id: uuidSchema
});

export const paginationQuerySchema = z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20)
});

export type IdParam = z.infer<typeof idParamSchema>;
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;
