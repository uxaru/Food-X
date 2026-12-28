/**
 * Google Maps Directions URLs for rider navigation.
 *
 * The Maps URL API caps a single Directions call at 9 waypoints (10 stops if
 * you count origin + destination). For batches with more stops, we chain
 * multiple URLs: each subsequent trip starts where the previous one ended,
 * so the rider only has to tap "Open Trip 2" once they finish Trip 1.
 *
 * `optimize:true` lets Google reorder the waypoints for the shortest route
 * — saves us from running a TSP solver. Free, robust, uses the Google Maps
 * app the rider already has installed.
 */

export type MapsStop = {
  /** Optional id for stable React keys. */
  id?: string;
  /** Free-form address; passed to Google Maps for geocoding when no lat/lng. */
  address: string;
  /** Optional precise coords; preferred over the text address when present. */
  lat?: number | null;
  lng?: number | null;
};

/** Maximum waypoints per Google Maps Directions URL (`api=1`). */
export const MAPS_WAYPOINT_LIMIT = 9;
/** Total stops we can fit in a single URL = origin + 9 waypoints + destination = 11. */
export const MAPS_STOPS_PER_URL = MAPS_WAYPOINT_LIMIT + 2;

function locStr(s: MapsStop): string {
  if (s.lat != null && s.lng != null) return `${s.lat},${s.lng}`;
  return s.address;
}

/**
 * Build one Directions URL for a single trip. Origin is given (e.g. the
 * kitchen address); the last stop in `stops` becomes the destination, and
 * everything in between is sent as `optimize:true` waypoints.
 *
 * Returns "" if `stops` is empty.
 */
export function buildMapsRouteUrl(stops: MapsStop[], origin: string): string {
  if (stops.length === 0) return "";
  const dest = stops[stops.length - 1];
  const middle = stops.slice(0, -1);
  const params = new URLSearchParams({
    api: "1",
    origin,
    destination: locStr(dest),
    travelmode: "driving",
  });
  if (middle.length > 0) {
    params.set("waypoints", "optimize:true|" + middle.map(locStr).join("|"));
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/**
 * Split a rider's stop list into one or more Maps URLs, respecting the
 * 9-waypoint cap. Each subsequent trip starts where the previous one
 * ended so the rider doesn't backtrack to the kitchen between trips.
 *
 * Each chunk is sized so origin + waypoints + destination fits in one URL:
 *   chunk size = MAPS_STOPS_PER_URL - 1 (origin is supplied separately)
 */
export function buildRiderRouteUrls(
  stops: MapsStop[],
  kitchen: string,
): string[] {
  if (stops.length === 0) return [];
  const perTrip = MAPS_STOPS_PER_URL - 1; // 1 origin + this many delivery stops
  const urls: string[] = [];
  let origin = kitchen;
  for (let i = 0; i < stops.length; i += perTrip) {
    const slice = stops.slice(i, i + perTrip);
    urls.push(buildMapsRouteUrl(slice, origin));
    // Next trip starts where this one ends so the rider doesn't drive back
    // to the kitchen between batches.
    origin = locStr(slice[slice.length - 1]);
  }
  return urls;
}

/**
 * Sum of haversine distances walking through the stops in order, starting
 * from `origin`. Returns null if any leg lacks coordinates — caller should
 * render a "—" instead of a misleading 0.
 */
export function approxRouteKm(
  stops: { lat?: number | null; lng?: number | null }[],
  origin: { lat: number; lng: number } | null,
): number | null {
  if (stops.length === 0) return 0;
  if (!origin) return null;
  for (const s of stops) {
    if (s.lat == null || s.lng == null) return null;
  }
  let km = 0;
  let prev = origin;
  for (const s of stops) {
    km += haversine(prev, { lat: s.lat as number, lng: s.lng as number });
    prev = { lat: s.lat as number, lng: s.lng as number };
  }
  return km;
}

function haversine(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return R * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}
