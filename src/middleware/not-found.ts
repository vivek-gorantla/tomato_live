import { Request, Response, NextFunction } from "express";
import { AppError } from "../shared/errors/app-error.js";

export function notFound(
  req: Request,
  _res: Response,
  next: NextFunction
) {
  next(
    new AppError(
      404,
      `Route not found: ${req.method} ${req.originalUrl}`,
      "ROUTE_NOT_FOUND"
    )
  );
}