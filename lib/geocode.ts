/**
 * Reverse-geocode a lat/lng pair into a human-readable address + Indian pincode
 * using OSM Nominatim. Free, no API key, but rate-limited to ~1 req/sec —
 * client should debounce.
 *
 * Required: a User-Agent identifying the app per OSM policy.
 */
export type ReverseGeocodeResult = {
  address: string;
  pincode: string | null;
  raw?: unknown;
};

export async function reverseGeocode(
  lat: number,
  lng: number,
): Promise<ReverseGeocodeResult | null> {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&addressdetails=1`;
    const res = await fetch(url, {
      headers: {
        // OSM TOU requires identifying contact info; PWA hostname is acceptable.
        "User-Agent": "Food X/1.0 (https://foodx.example)",
        Accept: "application/json",
      },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      display_name?: string;
      address?: {
        road?: string;
        neighbourhood?: string;
        suburb?: string;
        city?: string;
        town?: string;
        village?: string;
        state?: string;
        postcode?: string;
        house_number?: string;
      };
    };
    const a = data.address ?? {};
    const parts = [
      [a.house_number, a.road].filter(Boolean).join(" "),
      a.neighbourhood,
      a.suburb,
      a.city ?? a.town ?? a.village,
      a.state,
    ].filter((s): s is string => !!s && s.trim().length > 0);
    const address = parts.length ? parts.join(", ") : data.display_name ?? "";
    const pincode = a.postcode && /^\d{6}$/.test(a.postcode) ? a.postcode : null;
    return { address, pincode, raw: data };
  } catch (err) {
    console.warn("reverseGeocode failed:", (err as Error).message);
    return null;
  }
}
