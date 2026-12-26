import { Router } from "express";
import { z } from "zod";
import { DIETS } from "../../../models/types.js";
import { requireAuth } from "../../../middleware/auth.js";
import { requireDatabase } from "../../../middleware/requireDatabase.js";
import { createRateLimiter } from "../../../middleware/rateLimit.js";
import {
  getUserOrThrow,
  login,
  signup,
  toPublicUser,
  updateUserProfile,
} from "../services/authService.js";

const addressPatchSchema = z.object({
  label: z.string().min(1).max(60).optional(),
  street: z.string().min(1).max(200).optional(),
  city: z.string().min(1).max(80).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

const signupSchema = z.object({
  name: z.string().min(1).max(120),
  email: z.email(),
  password: z.string().min(6).max(128),
  city: z.string().min(1).max(80).optional(),
  diet: z.enum(DIETS).optional(),
  allergens: z.array(z.string().min(1)).optional(),
  budget: z.number().positive().nullable().optional(),
  address: addressPatchSchema.optional(),
});

const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(1),
});

const updateProfileSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  city: z.string().min(1).max(80).optional(),
  diet: z.enum(DIETS).optional(),
  allergens: z.array(z.string().min(1)).optional(),
  budget: z.number().positive().nullable().optional(),
  address: addressPatchSchema.optional(),
});

export const authRouter = Router();
const signupRateLimit = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 30,
  code: "AUTH_RATE_LIMITED",
  message: "Too many signup attempts. Try again later.",
});
const loginRateLimit = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 20,
  code: "AUTH_RATE_LIMITED",
  message: "Too many login attempts. Try again later.",
});

const handleSignup = async (
  req: Parameters<Parameters<typeof authRouter.post>[1]>[0],
  res: Parameters<Parameters<typeof authRouter.post>[1]>[1]
) => {
  const body = signupSchema.parse(req.body);
  const result = await signup(body);
  res.status(201).json(result);
};

authRouter.post("/signup", signupRateLimit, requireDatabase, handleSignup);
authRouter.post("/register", signupRateLimit, requireDatabase, handleSignup);

authRouter.post("/login", loginRateLimit, requireDatabase, async (req, res) => {
  const body = loginSchema.parse(req.body);
  const result = await login(body);
  res.json(result);
});

authRouter.get("/me", requireAuth, requireDatabase, async (req, res) => {
  const user = await getUserOrThrow(req.user!.id);
  res.json({ user: toPublicUser(user) });
});

authRouter.patch("/profile", requireAuth, requireDatabase, async (req, res) => {
  const body = updateProfileSchema.parse(req.body);
  const user = await updateUserProfile(req.user!.id, body);
  res.json({ user });
});
