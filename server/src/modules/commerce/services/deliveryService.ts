import type { AddressSnapshot } from "../../../models/types.js";
import { AppError } from "../../../middleware/errorHandler.js";

function normalizedCity(city: string): string {
  return city.trim().toLocaleLowerCase("en-IN");
}

export function isRestaurantServiceable(
  restaurant: { city: string },
  address: Pick<AddressSnapshot, "city">
): boolean {
  return normalizedCity(restaurant.city) === normalizedCity(address.city);
}

export function assertRestaurantCanDeliverToAddress(
  restaurant: { id: string; name: string; city: string },
  address: Pick<AddressSnapshot, "city">
): void {
  if (isRestaurantServiceable(restaurant, address)) {
    return;
  }

  throw new AppError(
    409,
    "DELIVERY_CITY_MISMATCH",
    `${restaurant.name} serves ${restaurant.city}, but the delivery address is in ${address.city}. Choose a restaurant in ${address.city} or update your delivery address in Preferences.`,
    {
      restaurantId: restaurant.id,
      restaurantCity: restaurant.city,
      deliveryCity: address.city,
    }
  );
}
