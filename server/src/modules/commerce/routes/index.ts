import { Router } from "express";
import { getDbStatus } from "../../../config/db.js";
import { env } from "../../../config/env.js";

export const commerceRouter = Router();

commerceRouter.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "twiggy-genie-api",
    environment: env.NODE_ENV,
    database: getDbStatus(),
    modules: {
      commerce: "phase-1-scaffold",
      mcp: "phase-3-pending",
      genie: "phase-4-pending",
    },
    timestamp: new Date().toISOString(),
  });
});

// Phase 2 will mount:
// - /auth (register, login, me, profile)
// - /restaurants & /dishes
// - /cart
// - /orders (preview, place, list, track, cancel, SSE events)
