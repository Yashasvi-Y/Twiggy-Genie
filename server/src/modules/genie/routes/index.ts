import { Router } from "express";
import { requireAuth } from "../../../middleware/auth.js";

export const genieRouter = Router();

/**
 * Genie AI assistant routes (/api/genie/*).
 * Phase 4 will implement SSE streaming chat with Gemini function calling
 * and multi-turn conversation persistence.
 */
genieRouter.post("/chat", requireAuth, (_req, res) => {
  res.status(501).json({
    error: {
      code: "NOT_IMPLEMENTED",
      message: "Genie AI SSE chat endpoint is scheduled for Phase 4.",
    },
  });
});
