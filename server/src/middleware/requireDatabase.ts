import type { NextFunction, Request, Response } from "express";
import { getDbStatus } from "../config/db.js";
import { AppError } from "./errorHandler.js";

export function requireDatabase(
  _req: Request,
  _res: Response,
  next: NextFunction
): void {
  if (getDbStatus() !== "connected") {
    next(
      new AppError(
        503,
        "DATABASE_UNAVAILABLE",
        "Database is temporarily unavailable. Please try again shortly."
      )
    );
    return;
  }
  next();
}
