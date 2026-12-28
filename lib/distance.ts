export type LatLng = { lat: number; lng: number };

/**
 * Great-circle distance between two lat/lng points using the haversine
 * formula. Result in kilometres. Accurate to ~0.5% for typical urban
 * deliveries (5-30 km range), which is well within the precision we
 * need for fee calculation.
 */
export function distanceKm(a: LatLng, b: LatLng): number {
  const R = 6371; // Earth's radius in km
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  const c = 2 * Math.asin(Math.min(1, Math.sqrt(h)));
  return R * c;
}
