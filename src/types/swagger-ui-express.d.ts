declare module "swagger-ui-express" {
    import type { RequestHandler } from "express";

    export interface SwaggerUiOptions {
        explorer?: boolean;
        customSiteTitle?: string;
        swaggerOptions?: Record<string, unknown>;
        [key: string]: unknown;
    }

    export const serve: RequestHandler[];
    export function setup(
        swaggerDoc: Record<string, unknown>,
        options?: SwaggerUiOptions
    ): RequestHandler;

    const swaggerUi: {
        serve: RequestHandler[];
        setup: typeof setup;
    };

    export default swaggerUi;
}
