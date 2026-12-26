import { Router } from "express";
import { z } from "zod";
import { DIETS } from "../../../models/types.js";
import { createEvalUserAndToken } from "../services/authService.js";
import { createRateLimiter } from "../../../middleware/rateLimit.js";
import { requireDatabase } from "../../../middleware/requireDatabase.js";

const evalTokenSchema = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(z.string().trim().min(1).max(80)).max(30).optional().default([]),
  city: z.string().trim().min(1).max(80),
  budget: z.number().finite().positive().max(1_000_000).nullable().optional(),
}).strict();

export const evalRouter = Router();
const evalTokenRateLimit = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 20,
  code: "EVAL_RATE_LIMITED",
  message: "Too many evaluation token requests. Try again later.",
});

/**
 * POST /api/eval/token
 * Creates a fresh isolated user with the requested profile and returns {"token":"..."}.
 */
evalRouter.post("/token", evalTokenRateLimit, requireDatabase, async (req, res) => {
  const body = evalTokenSchema.parse(req.body);
  const { token } = await createEvalUserAndToken(body);
  res.status(201).json({ token });
});
