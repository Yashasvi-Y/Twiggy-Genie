import { Router, type Request } from "express";
import { z } from "zod";
import { DIETS } from "../../../models/types.js";
import { optionalAuth } from "../../../middleware/auth.js";
import { requireDatabase } from "../../../middleware/requireDatabase.js";
import { getUserOrThrow } from "../services/authService.js";
import {
  getRestaurantById,
  getRestaurantMenu,
  searchDishes,
  searchRestaurants,
  type UserCatalogContext,
} from "../services/catalogService.js";

function parseCsvList(value: unknown): string[] | undefined {
  if (value === undefined || value === "") return undefined;
  const raw = Array.isArray(value) ? value.join(",") : String(value);
  const items = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

const optionalBool = z
  .enum(["true", "false", "1", "0"])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === "true" || v === "1"));

const searchRestaurantsQuerySchema = z.object({
  city: z.string().min(1).optional(),
  cuisine: z.string().min(1).optional(),
  q: z.string().min(1).optional(),
  diet: z.enum(DIETS).optional(),
  exclude_allergens: z.unknown().optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_price_band: z.coerce.number().int().min(1).max(4).optional(),
  max_price: z.coerce.number().positive().optional(),
  min_spice: z.coerce.number().int().min(0).max(5).optional(),
  max_spice: z.coerce.number().int().min(0).max(5).optional(),
  max_eta: z.coerce.number().positive().optional(),
  open_only: optionalBool,
  sort: z.enum(["rating", "eta", "price_asc", "price_desc"]).optional(),
  limit: z.coerce.number().int().min(1).max(120).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

const menuQuerySchema = z.object({
  q: z.string().min(1).optional(),
  diet: z.enum(DIETS).optional(),
  exclude_allergens: z.unknown().optional(),
  max_price: z.coerce.number().positive().optional(),
  min_spice: z.coerce.number().int().min(0).max(5).optional(),
  max_spice: z.coerce.number().int().min(0).max(5).optional(),
});

const searchDishesQuerySchema = z.object({
  q: z.string().min(1).optional(),
  city: z.string().min(1).optional(),
  cuisine: z.string().min(1).optional(),
  diet: z.enum(DIETS).optional(),
  exclude_allergens: z.unknown().optional(),
  max_price: z.coerce.number().positive().optional(),
  min_spice: z.coerce.number().int().min(0).max(5).optional(),
  max_spice: z.coerce.number().int().min(0).max(5).optional(),
  max_eta: z.coerce.number().positive().optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  open_only: optionalBool,
  sort: z.enum(["rating", "price_asc", "price_desc", "eta"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

async function resolveUserContext(req: Request): Promise<UserCatalogContext | undefined> {
  if (!req.user) return undefined;
  const user = await getUserOrThrow(req.user.id);
  return {
    profile: user.profile,
    coords: { lat: user.address.lat, lng: user.address.lng },
  };
}

export const catalogRouter = Router();

catalogRouter.get("/restaurants", optionalAuth, requireDatabase, async (req, res) => {
  const q = searchRestaurantsQuerySchema.parse(req.query);
  const userCtx = await resolveUserContext(req);
  const result = await searchRestaurants(
    {
      city: q.city,
      cuisine: q.cuisine,
      q: q.q,
      diet: q.diet,
      excludeAllergens: parseCsvList(q.exclude_allergens),
      minRating: q.min_rating,
      maxPriceBand: q.max_price_band,
      maxPrice: q.max_price,
      minSpice: q.min_spice,
      maxSpice: q.max_spice,
      maxEta: q.max_eta,
      openOnly: q.open_only,
      sort: q.sort,
      limit: q.limit,
      offset: q.offset,
    },
    userCtx
  );
  res.json(result);
});

catalogRouter.get("/restaurants/:id", optionalAuth, requireDatabase, async (req, res) => {
  const userCtx = await resolveUserContext(req);
  const restaurant = await getRestaurantById(String(req.params.id), userCtx);
  res.json({ restaurant });
});

catalogRouter.get("/restaurants/:id/menu", optionalAuth, requireDatabase, async (req, res) => {
  const q = menuQuerySchema.parse(req.query);
  const userCtx = await resolveUserContext(req);
  const result = await getRestaurantMenu(
    String(req.params.id),
    {
      q: q.q,
      diet: q.diet,
      excludeAllergens: parseCsvList(q.exclude_allergens),
      maxPrice: q.max_price,
      minSpice: q.min_spice,
      maxSpice: q.max_spice,
    },
    userCtx
  );
  res.json(result);
});

catalogRouter.get("/dishes/search", optionalAuth, requireDatabase, async (req, res) => {
  const q = searchDishesQuerySchema.parse(req.query);
  const userCtx = await resolveUserContext(req);
  const result = await searchDishes(
    {
      q: q.q,
      city: q.city,
      cuisine: q.cuisine,
      diet: q.diet,
      excludeAllergens: parseCsvList(q.exclude_allergens),
      maxPrice: q.max_price,
      minSpice: q.min_spice,
      maxSpice: q.max_spice,
      maxEta: q.max_eta,
      minRating: q.min_rating,
      openOnly: q.open_only,
      sort: q.sort,
      limit: q.limit,
    },
    userCtx
  );
  res.json(result);
});
