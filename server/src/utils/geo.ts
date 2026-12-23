export interface Coordinates {
  lat: number;
  lng: number;
}

/**
 * Default city centroid coordinates derived from data/restaurants.json.
 * Used when a user registers without specifying custom delivery coordinates.
 */
export const CITY_DEFAULT_COORDS: Record<string, Coordinates> = {
  Bengaluru: { lat: 12.96801, lng: 77.5871 },
  Chennai: { lat: 13.06893, lng: 80.27467 },
  Delhi: { lat: 28.62248, lng: 77.21457 },
  Hyderabad: { lat: 17.38923, lng: 78.48036 },
  Mumbai: { lat: 19.05897, lng: 72.87822 },
  Pune: { lat: 18.51159, lng: 73.87447 },
};

const EARTH_RADIUS_KM = 6371;
const AVG_RIDER_SPEED_KMH = 20;
const PICKUP_BUFFER_MINUTES = 5;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineKm(from: Coordinates, to: Coordinates): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.lat)) *
      Math.cos(toRadians(to.lat)) *
      Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * Estimate delivery ETA in minutes: prep_minutes + travel time from restaurant lat/lng to user address.
 */
export function estimateDeliveryEtaMinutes(
  prepMinutes: number,
  restaurantCoords: Coordinates,
  userCoords: Coordinates
): number {
  const distanceKm = haversineKm(restaurantCoords, userCoords);
  const travelMinutes = Math.ceil((distanceKm / AVG_RIDER_SPEED_KMH) * 60);
  return Math.max(1, prepMinutes + travelMinutes + PICKUP_BUFFER_MINUTES);
}
