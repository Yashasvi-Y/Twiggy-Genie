export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const ORDER_ACTIVE_FLOW = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

export const ORDER_STATUSES = [
  ...ORDER_ACTIVE_FLOW,
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const CANCELLABLE_STATUSES: readonly OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
];

export const TERMINAL_STATUSES: readonly OrderStatus[] = [
  "DELIVERED",
  "CANCELLED",
];

export interface AddressSnapshot {
  label: string;
  street: string;
  city: string;
  lat: number;
  lng: number;
}

export interface UserProfile {
  diet: Diet;
  allergens: string[];
  city: string;
  budget?: number | null;
}

export interface PricingSummary {
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
}

export interface LineItemSnapshot {
  dishId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  veg_type: VegType;
  jain_friendly: boolean;
  allergens: string[];
  prep_minutes: number;
}
