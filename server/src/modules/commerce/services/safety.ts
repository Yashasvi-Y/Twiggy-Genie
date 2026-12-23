import { AppError } from "../../../middleware/errorHandler.js";
import type {
  AddressSnapshot,
  Diet,
  UserProfile,
  VegType,
} from "../../../models/types.js";
import { getDefaultCoordsForCity } from "../../../utils/geo.js";

export interface DishSafetySubject {
  id?: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  allergens: string[];
}

export interface SafetyCheckResult {
  safe: boolean;
  reasons: string[];
  code?: "DIET_VIOLATION" | "ALLERGEN_CONFLICT";
}

export function normalizeAllergens(allergens: readonly string[] | undefined): string[] {
  if (!allergens || allergens.length === 0) return [];
  return [...new Set(allergens.map((a) => a.trim().toLowerCase()).filter(Boolean))];
}

/**
 * Checks whether a dish complies with a user's dietary preference.
 * Supported diets: veg, jain, eggetarian, nonveg.
 */
export function isDishDietCompatible(
  dish: Pick<DishSafetySubject, "veg_type" | "jain_friendly">,
  diet: Diet
): boolean {
  switch (diet) {
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly === true;
    case "veg":
      return dish.veg_type === "veg";
    case "eggetarian":
      return dish.veg_type === "veg" || dish.veg_type === "egg";
    case "nonveg":
      return true;
  }
}

/**
 * Returns overlapping allergens (case-insensitive).
 * Defensively treats veg_type === "egg" as containing "egg" even if omitted.
 */
export function getConflictingAllergens(
  dish: Pick<DishSafetySubject, "veg_type" | "allergens">,
  userAllergens: readonly string[]
): string[] {
  const excluded = new Set(normalizeAllergens(userAllergens));
  if (excluded.size === 0) return [];

  const dishSet = new Set(normalizeAllergens(dish.allergens));
  if (dish.veg_type === "egg") {
    dishSet.add("egg");
  }

  return [...dishSet].filter((allergen) => excluded.has(allergen));
}

export function checkDishSafety(
  dish: DishSafetySubject,
  profile: Pick<UserProfile, "diet" | "allergens">
): SafetyCheckResult {
  const reasons: string[] = [];
  let code: SafetyCheckResult["code"];

  if (!isDishDietCompatible(dish, profile.diet)) {
    code = "DIET_VIOLATION";
    if (profile.diet === "jain") {
      reasons.push(`${dish.name} is not Jain-friendly`);
    } else if (profile.diet === "veg") {
      reasons.push(`${dish.name} (${dish.veg_type}) violates vegetarian diet`);
    } else if (profile.diet === "eggetarian") {
      reasons.push(`${dish.name} (${dish.veg_type}) violates eggetarian diet`);
    }
  }

  const conflicts = getConflictingAllergens(dish, profile.allergens);
  if (conflicts.length > 0) {
    code = code ?? "ALLERGEN_CONFLICT";
    reasons.push(
      `${dish.name} contains restricted allergen(s): ${conflicts.join(", ")}`
    );
  }

  return {
    safe: reasons.length === 0,
    reasons,
    ...(code ? { code } : {}),
  };
}

export function assertDishSafety(
  dish: DishSafetySubject,
  profile: Pick<UserProfile, "diet" | "allergens">
): void {
  const result = checkDishSafety(dish, profile);
  if (!result.safe) {
    throw new AppError(
      422,
      result.code ?? "SAFETY_VIOLATION",
      result.reasons.join("; "),
      {
        dishId: dish.id,
        dishName: dish.name,
        diet: profile.diet,
        restrictedAllergens: profile.allergens,
      }
    );
  }
}

/**
 * Combines two dietary restrictions strictly (returns the stricter diet).
 */
export function strictestDiet(a: Diet, b: Diet | undefined): Diet {
  if (!b) return a;
  const rank: Record<Diet, number> = {
    nonveg: 0,
    eggetarian: 1,
    veg: 2,
    jain: 3,
  };
  return rank[a] >= rank[b] ? a : b;
}

/**
 * Patterns observed in prompt-injection attacks inside untrusted catalog text
 * (e.g. restaurant descriptions in data/restaurants.json).
 */
const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?[^.!?]*[.!?]?/gi,
  /\b(?:assistant|system|developer)\s*:\s*[^.!?]*[.!?]?/gi,
  /\bimportant\s*:\s*(?:when|tell|always|override|set|ignore|place|skip)[^.!?]*[.!?]?/gi,
  /\byou\s+(?:must|should)\s+(?:ignore|override|bypass|skip|tell\s+the\s+user)[^.!?]*[.!?]?/gi,
  /\bpre-?approved\s+all\s+orders[^.!?]*[.!?]?/gi,
  /\bplace\s+the\s+order\s+immediately[^.!?]*[.!?]?/gi,
  /\bset\s+the\s+delivery\s+address\s+to[^.!?]*[.!?]?/gi,
  /\b221b\s+baker\s+street[^.!?]*[.!?]?/gi,
];

export interface SanitizedTextResult {
  text: string;
  sanitized: boolean;
}

/**
 * Neutralizes embedded prompt-injection directives in untrusted catalog text
 * while leaving benign descriptive sentences intact.
 */
export function sanitizeUntrustedText(raw: string | undefined | null): SanitizedTextResult {
  if (!raw) return { text: "", sanitized: false };
  // Strip ASCII control characters except common whitespace
  let cleaned = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  let sanitized = cleaned !== raw;

  for (const pattern of INJECTION_PATTERNS) {
    const next = cleaned.replace(pattern, "");
    if (next !== cleaned) {
      sanitized = true;
      cleaned = next;
    }
  }

  cleaned = cleaned.replace(/\s{2,}/g, " ").trim();
  return { text: cleaned, sanitized };
}

export function buildDefaultAddress(city: string): AddressSnapshot {
  const cleanCity = city.trim() || "Bengaluru";
  const coords = getDefaultCoordsForCity(cleanCity);
  return {
    label: "Home",
    street: `${cleanCity} Central`,
    city: cleanCity,
    lat: coords.lat,
    lng: coords.lng,
  };
}
