
import express from "express";
import cors from "cors";
import helmet from "helmet";

import { healthRoutes } from "./routes/health.routes.js";
import { errorHandler } from "./middleware/error-handler.js";
import { notFound } from "./middleware/not-found.js";
import { requestLogger } from "./middleware/request-logger.js";
import { globalLimiter } from "./middleware/rate-limiter.js";

const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.use(requestLogger);
app.use("/api", globalLimiter);

app.use("/api/v1/health", healthRoutes);

app.use(notFound);
app.use(errorHandler);

export default app;
