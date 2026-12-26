import type { Request, RequestHandler } from "express";
import { AppError } from "./errorHandler.js";

export interface RateLimitEntry {
  startedAt: number;
  count: number;
}

export function cleanupExpiredRateLimitEntries(
  entries: Map<string, RateLimitEntry>,
  windowMs: number,
  now = Date.now()
): number {
  let removed = 0;
  for (const [key, entry] of entries) {
    if (now - entry.startedAt >= windowMs) {
      entries.delete(key);
      removed += 1;
    }
  }
  return removed;
}

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  code?: string;
  message?: string;
  keyGenerator?: (request: Request) => string;
}

export function createRateLimiter(options: RateLimitOptions): RequestHandler {
  if (!Number.isSafeInteger(options.windowMs) || options.windowMs < 1) {
    throw new Error("Rate-limit windowMs must be a positive integer.");
  }
  if (!Number.isSafeInteger(options.max) || options.max < 1) {
    throw new Error("Rate-limit max must be a positive integer.");
  }

  const entries = new Map<string, RateLimitEntry>();
  const cleanupInterval = setInterval(() => {
    cleanupExpiredRateLimitEntries(entries, options.windowMs);
  }, Math.max(25, Math.min(options.windowMs, 60_000)));
  cleanupInterval.unref();

  return (request, _response, next) => {
    const key = options.keyGenerator?.(request) ??
      request.ip ??
      request.socket.remoteAddress ??
      "unknown";
    const now = Date.now();
    const current = entries.get(key);
    if (!current || now - current.startedAt >= options.windowMs) {
      entries.set(key, { startedAt: now, count: 1 });
      next();
      return;
    }
    if (current.count >= options.max) {
      next(
        new AppError(
          429,
          options.code ?? "RATE_LIMITED",
          options.message ?? "Too many requests. Try again later."
        )
      );
      return;
    }
    current.count += 1;
    next();
  };
}
