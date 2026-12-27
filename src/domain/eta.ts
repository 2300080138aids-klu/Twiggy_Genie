/**
 * OUR ASSUMPTIONS (not values from the brief or dataset; documented in README):
 * - Road factor = 1.3 applied to great-circle (haversine) distance.
 * - Travel speed = 25 km/h.
 * - Restaurant ETA in search = shortest matching dish prep time + travel.
 * - Order ETA = longest prep time in the cart + travel.
 * All minutes are rounded up so we never promise an earlier delivery.
 */

const EARTH_RADIUS_KM = 6371;
const ROAD_FACTOR = 1.3;
const SPEED_KMH = 25;

export interface Coordinates {
  lat: number;
  lng: number;
}

export function haversineKm(from: Coordinates, to: Coordinates): number {
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(to.lat - from.lat);
  const dLng = toRad(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function travelMinutes(from: Coordinates, to: Coordinates): number {
  return ((haversineKm(from, to) * ROAD_FACTOR) / SPEED_KMH) * 60;
}

export function deliveryEtaMinutes(prepMinutes: number, from: Coordinates, to: Coordinates): number {
  return Math.ceil(prepMinutes + travelMinutes(from, to));
}

export const CITY_CENTRES: Record<string, Coordinates> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};
