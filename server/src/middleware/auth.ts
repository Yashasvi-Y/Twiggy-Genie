import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { AppError } from "./errorHandler.js";

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: "user" | "admin";
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

function getJwtSecret(): string {
  if (!env.JWT_SECRET) {
    throw new AppError(
      500,
      "AUTH_NOT_CONFIGURED",
      "JWT_SECRET environment variable is not configured"
    );
  }
  return env.JWT_SECRET;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return null;
  }
  const token = header.slice("Bearer ".length).trim();
  return token.length > 0 ? token : null;
}

export function verifyAccessToken(token: string): AuthenticatedUser {
  const payload = jwt.verify(token, getJwtSecret());
  if (
    typeof payload !== "object" ||
    payload === null ||
    typeof payload.sub !== "string" ||
    typeof payload.email !== "string"
  ) {
    throw new AppError(401, "INVALID_TOKEN", "Malformed authentication token");
  }
  const role = payload.role === "admin" ? "admin" : "user";
  return {
    id: payload.sub,
    email: payload.email,
    role,
  };
}

/**
 * Requires a valid Bearer JWT. Shared by Commerce REST routes, Genie AI routes, and /mcp.
 */
export function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const token = extractBearerToken(req);
  if (!token) {
    next(
      new AppError(
        401,
        "MISSING_TOKEN",
        "Authorization header with Bearer token is required"
      )
    );
    return;
  }

  try {
    req.user = verifyAccessToken(token);
    next();
  } catch (err) {
    if (err instanceof AppError) {
      next(err);
      return;
    }
    next(
      new AppError(401, "INVALID_TOKEN", "Authentication token is invalid or expired")
    );
  }
}
