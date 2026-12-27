import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import swaggerUi from "swagger-ui-express";

import { env } from "./config/env.js";
import { openApiSpec } from "./docs/openapi.js";
import { healthRoutes } from "./routes/health.routes.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { restaurantRoutes } from "./modules/restaurants/restaurant.routes.js";
import { orderRoutes } from "./modules/orders/order.routes.js";
import { riderRoutes } from "./modules/riders/rider.routes.js";
import { dispatchRoutes } from "./modules/dispatch/dispatch.routes.js";
import { deliveryRoutes } from "./modules/tracking/delivery.routes.js";
import { trackingRoutes } from "./modules/tracking/tracking.routes.js";
import {
    mockPaymentRoutes,
    paymentRoutes,
    paymentWebhookRoutes
} from "./modules/payments/payment.routes.js";
import { supportRoutes } from "./modules/support/support.routes.js";
import {
    compatOrderRoutes,
    compatPaymentWebhookRoutes,
    compatRiderRoutes,
    compatSupportRoutes,
    evalRoutes
} from "./modules/compat/compat.routes.js";
import { errorHandler } from "./middleware/error-handler.js";
import { notFound } from "./middleware/not-found.js";
import { requestLogger } from "./middleware/request-logger.js";
import { globalLimiter } from "./middleware/rate-limiter.js";
import { AppError } from "./shared/errors/app-error.js";

const app = express();

if (env.TRUST_PROXY > 0) {
    app.set("trust proxy", env.TRUST_PROXY);
}

app.use(helmet());
app.use(
    cors({
        origin(origin, callback) {
            if (!origin) {
                return callback(null, true);
            }
            if (env.CORS_ORIGINS.includes(origin)) {
                return callback(null, true);
            }
            return callback(
                new AppError(403, "Origin not allowed by CORS", "CORS_FORBIDDEN")
            );
        },
        credentials: true,
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: [
            "Content-Type",
            "Authorization",
            "X-Request-ID",
            "Idempotency-Key",
            "Last-Event-ID",
            "X-Payment-Signature",
            "X-Payment-Event-Id",
            "X-Signature"
        ]
    })
);
app.use(requestLogger);
app.use("/api", globalLimiter);

// Webhook routes MUST be registered before express.json() to preserve raw request bytes.
app.use("/api/v1/payments/webhooks", paymentWebhookRoutes);
app.use("/api/payments", compatPaymentWebhookRoutes);

app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

app.get("/", (_req, res) => {
    res.redirect(302, "/docs");
});

// OpenAPI documentation (relaxed CSP only on Swagger UI route).
app.get("/docs/openapi.json", (_req, res) => {
    res.status(200).json(openApiSpec);
});
app.use(
    "/docs",
    helmet.contentSecurityPolicy({
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", "data:"]
        }
    }),
    swaggerUi.serve,
    swaggerUi.setup(openApiSpec, {
        customSiteTitle: "Tomato Live API Docs"
    })
);

// Contract routes matching the evaluation specification (/api/*)
app.use("/api/orders", compatOrderRoutes);
app.use("/api/riders", compatRiderRoutes);
app.use("/api/support", compatSupportRoutes);
app.use("/api/dispatch", dispatchRoutes);
if (env.ENABLE_EVAL_HOOKS) {
    app.use("/api/eval", evalRoutes);
}

app.use("/api/v1/health", healthRoutes);
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/restaurants", restaurantRoutes);
app.use("/api/v1/orders", orderRoutes);
app.use("/api/v1/payments", paymentRoutes);
if (env.NODE_ENV !== "production" && env.ENABLE_MOCK_PAYMENTS) {
    app.use("/api/v1/mock-payments", mockPaymentRoutes);
}
app.use("/api/v1/riders", riderRoutes);
app.use("/api/v1/dispatch", dispatchRoutes);
app.use("/api/v1/deliveries", deliveryRoutes);
app.use("/api/v1/tracking", trackingRoutes);
app.use("/api/v1/support", supportRoutes);

app.use(notFound);
app.use(errorHandler);

export default app;
