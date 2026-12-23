import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { connectDatabase, disconnectDatabase } from "../config/db.js";
import { Dish, Restaurant, VEG_TYPES } from "../models/index.js";
import { logger } from "../utils/logger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "../../../data");

const rawRestaurantSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string().optional().default(""),
  lat: z.number(),
  lng: z.number(),
  rating: z.number().min(0).max(5).optional().default(0),
  open_hours: z.string().optional().default("10:00-23:00"),
  is_open: z.boolean().optional().default(true),
  price_band: z.number().int().min(1).max(4).optional().default(2),
});

const rawDishSchema = z.object({
  id: z.string().min(1),
  restaurant_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean().optional().default(false),
  spice_level: z.number().int().min(0).max(5).optional().default(0),
  allergens: z.array(z.string()).optional().default([]),
  price: z.number().min(0),
  prep_minutes: z.number().int().min(1).optional().default(15),
  rating: z.number().min(0).max(5).optional().default(0),
});

export interface SeedResult {
  restaurantsUpserted: number;
  dishesUpserted: number;
  totalRestaurants: number;
  totalDishes: number;
}

/**
 * Idempotently seeds restaurants (R001–R120) and dishes (D0001–D3000)
 * from /data JSON files using bulkWrite upserts keyed by dataset `id`.
 */
export async function seedCatalog(dataDir: string = DATA_DIR): Promise<SeedResult> {
  const [restaurantsRaw, dishesRaw] = await Promise.all([
    fs.readFile(path.join(dataDir, "restaurants.json"), "utf8"),
    fs.readFile(path.join(dataDir, "dishes.json"), "utf8"),
  ]);

  const restaurantsParsed = z.array(rawRestaurantSchema).parse(JSON.parse(restaurantsRaw));
  const dishesParsed = z.array(rawDishSchema).parse(JSON.parse(dishesRaw));

  const restaurantOps = restaurantsParsed.map((r) => ({
    updateOne: {
      filter: { id: r.id },
      update: {
        $set: {
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          description: r.description,
          lat: r.lat,
          lng: r.lng,
          location: {
            type: "Point" as const,
            coordinates: [r.lng, r.lat] as [number, number],
          },
          rating: r.rating,
          open_hours: r.open_hours,
          is_open: r.is_open,
          price_band: r.price_band,
        },
      },
      upsert: true,
    },
  }));

  const dishOps = dishesParsed.map((d) => {
    const normalizedAllergens = [
      ...new Set(d.allergens.map((a) => a.trim().toLowerCase()).filter(Boolean)),
    ];
    return {
      updateOne: {
        filter: { id: d.id },
        update: {
          $set: {
            id: d.id,
            restaurant_id: d.restaurant_id,
            name: d.name,
            veg_type: d.veg_type,
            jain_friendly: d.veg_type === "veg" ? d.jain_friendly : false,
            spice_level: d.spice_level,
            allergens: normalizedAllergens,
            price: d.price,
            prep_minutes: d.prep_minutes,
            rating: d.rating,
          },
        },
        upsert: true,
      },
    };
  });

  const [rRes, dRes] = await Promise.all([
    Restaurant.bulkWrite(restaurantOps, { ordered: false }),
    Dish.bulkWrite(dishOps, { ordered: false }),
  ]);

  await Promise.all([Restaurant.syncIndexes(), Dish.syncIndexes()]);

  const [totalRestaurants, totalDishes] = await Promise.all([
    Restaurant.countDocuments(),
    Dish.countDocuments(),
  ]);

  return {
    restaurantsUpserted: rRes.upsertedCount,
    dishesUpserted: dRes.upsertedCount,
    totalRestaurants,
    totalDishes,
  };
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  (async () => {
    await connectDatabase();
    const result = await seedCatalog();
    logger.info("Catalog seed completed", { ...result });
    await disconnectDatabase();
  })().catch((err: unknown) => {
    logger.error("Catalog seed failed", {
      message: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  });
}
