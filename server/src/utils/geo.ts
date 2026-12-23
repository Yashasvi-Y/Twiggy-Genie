export interface Coordinates {
  lat: number;
  lng: number;
}

/**
 * Default city centroid coordinates derived from data/restaurants.json,
 * plus major Indian cities supported for eval/signup profiles (e.g. Jaipur).
 */
export const CITY_DEFAULT_COORDS: Record<string, Coordinates> = {
  Bengaluru: { lat: 12.96801, lng: 77.5871 },
  Chennai: { lat: 13.06893, lng: 80.27467 },
  Delhi: { lat: 28.62248, lng: 77.21457 },
  Hyderabad: { lat: 17.38923, lng: 78.48036 },
  Mumbai: { lat: 19.05897, lng: 72.87822 },
  Pune: { lat: 18.51159, lng: 73.87447 },
  Jaipur: { lat: 26.9124, lng: 75.7873 },
  Kolkata: { lat: 22.5726, lng: 88.3639 },
  Ahmedabad: { lat: 23.0225, lng: 72.5714 },
  Kochi: { lat: 9.9312, lng: 76.2673 },
};

const FALLBACK_COORDS: Coordinates = CITY_DEFAULT_COORDS.Bengaluru;

export function getDefaultCoordsForCity(city: string): Coordinates {
  const normalized = city.trim().toLowerCase();
  for (const [key, coords] of Object.entries(CITY_DEFAULT_COORDS)) {
    if (key.toLowerCase() === normalized) {
      return { ...coords };
    }
  }
  return { ...FALLBACK_COORDS };
}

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
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

/**
 * Estimate travel time in minutes from restaurant lat/lng to user address.
 */
export function estimateTravelMinutes(
  restaurantCoords: Coordinates,
  userCoords: Coordinates
): number {
  const distanceKm = haversineKm(restaurantCoords, userCoords);
  return Math.ceil((distanceKm / AVG_RIDER_SPEED_KMH) * 60) + PICKUP_BUFFER_MINUTES;
}

/**
 * Estimate delivery ETA in minutes: prep_minutes + distance-based travel time.
 */
export function estimateDeliveryEtaMinutes(
  prepMinutes: number,
  restaurantCoords: Coordinates,
  userCoords: Coordinates
): number {
  return Math.max(1, prepMinutes + estimateTravelMinutes(restaurantCoords, userCoords));
}
