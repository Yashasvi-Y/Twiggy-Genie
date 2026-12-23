import { Dish, type IDish } from "../../../models/Dish.js";
import { Restaurant, type IRestaurant } from "../../../models/Restaurant.js";
import type { Diet, UserProfile } from "../../../models/types.js";
import { AppError } from "../../../middleware/errorHandler.js";
import {
  estimateDeliveryEtaMinutes,
  estimateTravelMinutes,
  getDefaultCoordsForCity,
  haversineKm,
  type Coordinates,
} from "../../../utils/geo.js";
import {
  checkDishSafety,
  normalizeAllergens,
  sanitizeUntrustedText,
  strictestDiet,
} from "./safety.js";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface SearchRestaurantsParams {
  city?: string;
  cuisine?: string;
  q?: string;
  diet?: Diet;
  excludeAllergens?: string[];
  minRating?: number;
  maxPriceBand?: number;
  maxPrice?: number;
  maxSpice?: number;
  minSpice?: number;
  maxEta?: number;
  openOnly?: boolean;
  sort?: "rating" | "eta" | "price_asc" | "price_desc";
  limit?: number;
  offset?: number;
}

export interface UserCatalogContext {
  profile: UserProfile;
  coords: Coordinates;
}

export interface RestaurantSearchResult {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  data_trust: "untrusted_catalog_data";
  description_sanitized: boolean;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  accepts_orders: boolean;
  price_band: number;
  distance_km: number;
  eta_minutes: number;
  min_dish_price: number | null;
  max_dish_price: number | null;
  compatible_dish_count: number;
}

export interface DishView {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes: number;
}

function serializeRestaurantBase(
  r: IRestaurant,
  userCoords: Coordinates,
  stats?: {
    minPrep: number;
    minPrice: number | null;
    maxPrice: number | null;
    compatibleCount: number;
  }
): RestaurantSearchResult {
  const restCoords = { lat: r.lat, lng: r.lng };
  const distanceKm = haversineKm(restCoords, userCoords);
  const travelMinutes = estimateTravelMinutes(restCoords, userCoords);
  const minPrep = stats?.minPrep ?? 15;
  const sanitized = sanitizeUntrustedText(r.description);

  return {
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: sanitized.text,
    data_trust: "untrusted_catalog_data",
    description_sanitized: sanitized.sanitized,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    open_hours: r.open_hours,
    is_open: r.is_open,
    accepts_orders: r.is_open,
    price_band: r.price_band,
    distance_km: distanceKm,
    eta_minutes: Math.max(1, minPrep + travelMinutes),
    min_dish_price: stats?.minPrice ?? null,
    max_dish_price: stats?.maxPrice ?? null,
    compatible_dish_count: stats?.compatibleCount ?? 0,
  };
}

function buildEffectiveFilter(
  params: {
    diet?: Diet;
    excludeAllergens?: string[];
  },
  userCtx?: UserCatalogContext
): { diet?: Diet; allergens: string[] } {
  // User profile safety constraints are strictly enforced and cannot be weakened by query params.
  const diet = userCtx
    ? strictestDiet(userCtx.profile.diet, params.diet)
    : params.diet;
  const allergens = normalizeAllergens([
    ...(userCtx?.profile.allergens ?? []),
    ...(params.excludeAllergens ?? []),
  ]);
  return { diet, allergens };
}

function dishMatchesQueryFilters(
  dish: IDish,
  filters: {
    diet?: Diet;
    allergens: string[];
    maxPrice?: number;
    minSpice?: number;
    maxSpice?: number;
    q?: string;
  }
): boolean {
  const effectiveProfile = {
    diet: filters.diet ?? "nonveg",
    allergens: filters.allergens,
  };
  if (!checkDishSafety(dish, effectiveProfile).safe) {
    return false;
  }
  if (filters.maxPrice !== undefined && dish.price > filters.maxPrice) {
    return false;
  }
  if (filters.minSpice !== undefined && dish.spice_level < filters.minSpice) {
    return false;
  }
  if (filters.maxSpice !== undefined && dish.spice_level > filters.maxSpice) {
    return false;
  }
  return true;
}

export async function searchRestaurants(
  params: SearchRestaurantsParams,
  userCtx?: UserCatalogContext
): Promise<{ total: number; restaurants: RestaurantSearchResult[] }> {
  const mongoFilter: Record<string, unknown> = {};

  if (params.city) {
    mongoFilter.city = new RegExp(`^${escapeRegex(params.city.trim())}$`, "i");
  }
  if (params.cuisine) {
    mongoFilter.cuisine = new RegExp(escapeRegex(params.cuisine.trim()), "i");
  }
  if (params.openOnly) {
    mongoFilter.is_open = true;
  }
  if (params.minRating !== undefined) {
    mongoFilter.rating = { $gte: params.minRating };
  }
  if (params.maxPriceBand !== undefined) {
    mongoFilter.price_band = { $lte: params.maxPriceBand };
  }

  const restaurants = await Restaurant.find(mongoFilter).lean<IRestaurant[]>();
  if (restaurants.length === 0) {
    return { total: 0, restaurants: [] };
  }

  const restaurantIds = restaurants.map((r) => r.id);
  const dishes = await Dish.find({ restaurant_id: { $in: restaurantIds } }).lean<
    IDish[]
  >();

  const dishesByRestaurant = new Map<string, IDish[]>();
  for (const d of dishes) {
    const bucket = dishesByRestaurant.get(d.restaurant_id);
    if (bucket) {
      bucket.push(d);
    } else {
      dishesByRestaurant.set(d.restaurant_id, [d]);
    }
  }

  const effective = buildEffectiveFilter(params, userCtx);
  const searchTerm = params.q?.trim().toLowerCase();
  const requireDishCompatibility =
    effective.diet !== undefined ||
    effective.allergens.length > 0 ||
    params.maxPrice !== undefined ||
    params.minSpice !== undefined ||
    params.maxSpice !== undefined;

  const results: RestaurantSearchResult[] = [];

  for (const r of restaurants) {
    const rDishes = dishesByRestaurant.get(r.id) ?? [];
    const userCoords = userCtx?.coords ?? getDefaultCoordsForCity(r.city);

    const compatibleDishes = rDishes.filter((d) =>
      dishMatchesQueryFilters(d, {
        diet: effective.diet,
        allergens: effective.allergens,
        maxPrice: params.maxPrice,
        minSpice: params.minSpice,
        maxSpice: params.maxSpice,
      })
    );

    if (requireDishCompatibility && compatibleDishes.length === 0) {
      continue;
    }

    if (searchTerm) {
      const restMatches =
        r.name.toLowerCase().includes(searchTerm) ||
        r.cuisine.toLowerCase().includes(searchTerm) ||
        r.city.toLowerCase().includes(searchTerm);
      const dishMatches = compatibleDishes.some((d) =>
        d.name.toLowerCase().includes(searchTerm)
      );
      if (!restMatches && !dishMatches) {
        continue;
      }
    }

    const statsSource = compatibleDishes.length > 0 ? compatibleDishes : rDishes;
    const minPrep =
      statsSource.length > 0
        ? Math.min(...statsSource.map((d) => d.prep_minutes))
        : 15;
    const minPrice =
      statsSource.length > 0
        ? Math.min(...statsSource.map((d) => d.price))
        : null;
    const maxPrice =
      statsSource.length > 0
        ? Math.max(...statsSource.map((d) => d.price))
        : null;

    const view = serializeRestaurantBase(r, userCoords, {
      minPrep,
      minPrice,
      maxPrice,
      compatibleCount: compatibleDishes.length,
    });

    if (params.maxEta !== undefined && view.eta_minutes > params.maxEta) {
      continue;
    }

    results.push(view);
  }

  const sortBy = params.sort ?? "rating";
  results.sort((a, b) => {
    if (sortBy === "eta") return a.eta_minutes - b.eta_minutes;
    if (sortBy === "price_asc") {
      return (a.min_dish_price ?? Infinity) - (b.min_dish_price ?? Infinity);
    }
    if (sortBy === "price_desc") {
      return (b.min_dish_price ?? -1) - (a.min_dish_price ?? -1);
    }
    return b.rating - a.rating || a.eta_minutes - b.eta_minutes;
  });

  const offset = params.offset ?? 0;
  const limit = params.limit ?? 50;
  return {
    total: results.length,
    restaurants: results.slice(offset, offset + limit),
  };
}

export async function getRestaurantById(
  restaurantId: string,
  userCtx?: UserCatalogContext
): Promise<RestaurantSearchResult> {
  const restaurant = await Restaurant.findOne({ id: restaurantId }).lean<IRestaurant>();
  if (!restaurant) {
    throw new AppError(
      404,
      "RESTAURANT_NOT_FOUND",
      `Restaurant '${restaurantId}' not found`
    );
  }

  const dishes = await Dish.find({ restaurant_id: restaurant.id }).lean<IDish[]>();
  const effective = buildEffectiveFilter({}, userCtx);
  const compatible = dishes.filter((d) =>
    dishMatchesQueryFilters(d, effective)
  );
  const statsSource = compatible.length > 0 ? compatible : dishes;
  const userCoords = userCtx?.coords ?? getDefaultCoordsForCity(restaurant.city);

  return serializeRestaurantBase(restaurant, userCoords, {
    minPrep:
      statsSource.length > 0
        ? Math.min(...statsSource.map((d) => d.prep_minutes))
        : 15,
    minPrice:
      statsSource.length > 0 ? Math.min(...statsSource.map((d) => d.price)) : null,
    maxPrice:
      statsSource.length > 0 ? Math.max(...statsSource.map((d) => d.price)) : null,
    compatibleCount: compatible.length,
  });
}

export interface GetMenuParams {
  diet?: Diet;
  excludeAllergens?: string[];
  maxPrice?: number;
  minSpice?: number;
  maxSpice?: number;
  q?: string;
}

export async function getRestaurantMenu(
  restaurantId: string,
  params: GetMenuParams = {},
  userCtx?: UserCatalogContext
): Promise<{
  restaurant: RestaurantSearchResult;
  dishes: DishView[];
  total: number;
  filtered_out_count: number;
}> {
  const restaurant = await Restaurant.findOne({ id: restaurantId }).lean<IRestaurant>();
  if (!restaurant) {
    throw new AppError(
      404,
      "RESTAURANT_NOT_FOUND",
      `Restaurant '${restaurantId}' not found`
    );
  }

  const allDishes = await Dish.find({ restaurant_id: restaurant.id })
    .sort({ id: 1 })
    .lean<IDish[]>();

  const effective = buildEffectiveFilter(params, userCtx);
  const searchTerm = params.q?.trim().toLowerCase();
  const userCoords = userCtx?.coords ?? getDefaultCoordsForCity(restaurant.city);
  const restCoords = { lat: restaurant.lat, lng: restaurant.lng };

  const filtered = allDishes.filter((d) => {
    if (
      !dishMatchesQueryFilters(d, {
        diet: effective.diet,
        allergens: effective.allergens,
        maxPrice: params.maxPrice,
        minSpice: params.minSpice,
        maxSpice: params.maxSpice,
      })
    ) {
      return false;
    }
    if (searchTerm && !d.name.toLowerCase().includes(searchTerm)) {
      return false;
    }
    return true;
  });

  const dishViews: DishView[] = filtered.map((d) => ({
    id: d.id,
    restaurant_id: d.restaurant_id,
    name: d.name,
    veg_type: d.veg_type,
    jain_friendly: d.jain_friendly,
    spice_level: d.spice_level,
    allergens: [...d.allergens],
    price: d.price,
    prep_minutes: d.prep_minutes,
    rating: d.rating,
    eta_minutes: estimateDeliveryEtaMinutes(d.prep_minutes, restCoords, userCoords),
  }));

  const statsSource = filtered.length > 0 ? filtered : allDishes;
  const restaurantView = serializeRestaurantBase(restaurant, userCoords, {
    minPrep:
      statsSource.length > 0
        ? Math.min(...statsSource.map((d) => d.prep_minutes))
        : 15,
    minPrice:
      statsSource.length > 0 ? Math.min(...statsSource.map((d) => d.price)) : null,
    maxPrice:
      statsSource.length > 0 ? Math.max(...statsSource.map((d) => d.price)) : null,
    compatibleCount: filtered.length,
  });

  return {
    restaurant: restaurantView,
    dishes: dishViews,
    total: dishViews.length,
    filtered_out_count: allDishes.length - filtered.length,
  };
}

export interface SearchDishesParams {
  q?: string;
  city?: string;
  cuisine?: string;
  diet?: Diet;
  excludeAllergens?: string[];
  maxPrice?: number;
  minSpice?: number;
  maxSpice?: number;
  maxEta?: number;
  minRating?: number;
  openOnly?: boolean;
  sort?: "rating" | "price_asc" | "price_desc" | "eta";
  limit?: number;
}

export async function searchDishes(
  params: SearchDishesParams,
  userCtx?: UserCatalogContext
): Promise<{
  total: number;
  dishes: Array<
    DishView & {
      restaurant_name: string;
      restaurant_city: string;
      restaurant_cuisine: string;
      restaurant_is_open: boolean;
    }
  >;
}> {
  const restFilter: Record<string, unknown> = {};
  if (params.city) {
    restFilter.city = new RegExp(`^${escapeRegex(params.city.trim())}$`, "i");
  }
  if (params.cuisine) {
    restFilter.cuisine = new RegExp(escapeRegex(params.cuisine.trim()), "i");
  }
  if (params.openOnly) {
    restFilter.is_open = true;
  }

  const restaurants = await Restaurant.find(restFilter).lean<IRestaurant[]>();
  const restMap = new Map(restaurants.map((r) => [r.id, r]));
  if (restMap.size === 0) {
    return { total: 0, dishes: [] };
  }

  const dishFilter: Record<string, unknown> = {
    restaurant_id: { $in: [...restMap.keys()] },
  };
  if (params.q?.trim()) {
    dishFilter.name = new RegExp(escapeRegex(params.q.trim()), "i");
  }
  if (params.minRating !== undefined) {
    dishFilter.rating = { $gte: params.minRating };
  }

  const dishes = await Dish.find(dishFilter).lean<IDish[]>();
  const effective = buildEffectiveFilter(params, userCtx);

  const views = dishes
    .filter((d) =>
      dishMatchesQueryFilters(d, {
        diet: effective.diet,
        allergens: effective.allergens,
        maxPrice: params.maxPrice,
        minSpice: params.minSpice,
        maxSpice: params.maxSpice,
      })
    )
    .map((d) => {
      const r = restMap.get(d.restaurant_id)!;
      const userCoords = userCtx?.coords ?? getDefaultCoordsForCity(r.city);
      const eta = estimateDeliveryEtaMinutes(
        d.prep_minutes,
        { lat: r.lat, lng: r.lng },
        userCoords
      );
      return {
        id: d.id,
        restaurant_id: d.restaurant_id,
        restaurant_name: r.name,
        restaurant_city: r.city,
        restaurant_cuisine: r.cuisine,
        restaurant_is_open: r.is_open,
        name: d.name,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly,
        spice_level: d.spice_level,
        allergens: [...d.allergens],
        price: d.price,
        prep_minutes: d.prep_minutes,
        rating: d.rating,
        eta_minutes: eta,
      };
    })
    .filter((d) => params.maxEta === undefined || d.eta_minutes <= params.maxEta);

  const sortBy = params.sort ?? "rating";
  views.sort((a, b) => {
    if (sortBy === "price_asc") return a.price - b.price;
    if (sortBy === "price_desc") return b.price - a.price;
    if (sortBy === "eta") return a.eta_minutes - b.eta_minutes;
    return b.rating - a.rating || a.price - b.price;
  });

  const limit = params.limit ?? 50;
  return {
    total: views.length,
    dishes: views.slice(0, limit),
  };
}
