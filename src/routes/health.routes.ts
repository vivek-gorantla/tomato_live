
import { Router } from "express";
import { prisma } from "../config/database.js";
import { redis } from "../config/redis.js";

export const healthRoutes = Router();

healthRoutes.get("/", async (_req, res) => {
  const checks = await Promise.allSettled([
    prisma.$queryRaw`SELECT 1`,
    redis.ping()
  ]);

  const database = checks[0].status === "fulfilled";
  const cache = checks[1].status === "fulfilled";

  const healthy = database && cache;

  res.status(healthy ? 200 : 503).json({
    success: healthy,
    service: "tomato-live",
    dependencies: {
      database: database ? "connected" : "disconnected",
      redis: cache ? "connected" : "disconnected"
    }
  });
});
