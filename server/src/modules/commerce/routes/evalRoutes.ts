import { Router } from "express";
import { z } from "zod";
import { DIETS } from "../../../models/types.js";
import { createEvalUserAndToken } from "../services/authService.js";

const evalTokenSchema = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(z.string().min(1)).optional().default([]),
  city: z.string().min(1).max(80),
  budget: z.number().positive().nullable().optional(),
});

export const evalRouter = Router();

/**
 * POST /api/eval/token
 * Creates a fresh isolated user with the requested profile and returns {"token":"..."}.
 */
evalRouter.post("/token", async (req, res) => {
  const body = evalTokenSchema.parse(req.body);
  const { token } = await createEvalUserAndToken(body);
  res.status(201).json({ token });
});
