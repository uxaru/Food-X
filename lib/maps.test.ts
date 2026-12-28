import { describe, expect, it } from "vitest";
import {
  MAPS_STOPS_PER_URL,
  MAPS_WAYPOINT_LIMIT,
  buildMapsRouteUrl,
  buildRiderRouteUrls,
  approxRouteKm,
} from "./maps";

const KITCHEN = "Food X Kitchen";

describe("buildMapsRouteUrl", () => {
  it("returns empty string for no stops", () => {
    expect(buildMapsRouteUrl([], KITCHEN)).toBe("");
  });

  it("uses lat/lng when available, address otherwise", () => {
    const url = buildMapsRouteUrl(
      [
        { address: "X", lat: 13.05, lng: 80.2 },
        { address: "Y" },
      ],
      KITCHEN,
    );
    expect(url).toContain("origin=Food+X+Kitchen");
    // Destination is the last stop (no lat/lng) → text address
    expect(url).toContain("destination=Y");
    // Waypoint with lat/lng
    expect(url).toContain("optimize%3Atrue%7C13.05%2C80.2");
    expect(url).toContain("travelmode=driving");
  });

  it("omits the waypoints param when there is exactly one stop", () => {
    const url = buildMapsRouteUrl([{ address: "Solo" }], KITCHEN);
    expect(url).toContain("destination=Solo");
    expect(url).not.toContain("waypoints=");
  });
});

describe("buildRiderRouteUrls", () => {
  it("packs up to MAPS_STOPS_PER_URL into one URL", () => {
    const stops = Array.from({ length: MAPS_STOPS_PER_URL - 1 }, (_, i) => ({
      address: `Stop ${i}`,
    }));
    const urls = buildRiderRouteUrls(stops, KITCHEN);
    expect(urls).toHaveLength(1);
  });

  it("chains origin to previous trip's last stop on overflow", () => {
    // 25 stops → ceil(25 / (MAPS_STOPS_PER_URL - 1)) = ceil(25/10) = 3 trips
    const stops = Array.from({ length: 25 }, (_, i) => ({ address: `S${i}` }));
    const urls = buildRiderRouteUrls(stops, KITCHEN);
    expect(urls).toHaveLength(3);
    expect(urls[0]).toContain("origin=Food+X+Kitchen");
    // Trip 2's origin = trip 1's last stop (S9 since chunk is 10 stops, 0..9)
    expect(urls[1]).toContain("origin=S9");
    // Trip 3's origin = trip 2's last stop (S19)
    expect(urls[2]).toContain("origin=S19");
  });

  it("returns empty array for no stops", () => {
    expect(buildRiderRouteUrls([], KITCHEN)).toEqual([]);
  });
});

describe("approxRouteKm", () => {
  it("returns 0 for empty stops", () => {
    expect(approxRouteKm([], { lat: 13, lng: 80 })).toBe(0);
  });

  it("returns null when any stop is missing coords", () => {
    const r = approxRouteKm([{ lat: 13, lng: 80 }, { lat: null, lng: null }], {
      lat: 13,
      lng: 80,
    });
    expect(r).toBeNull();
  });

  it("returns null when no origin", () => {
    expect(approxRouteKm([{ lat: 13, lng: 80 }], null)).toBeNull();
  });

  it("sums leg distances starting from origin", () => {
    // ~ Chennai centre to nearby points; just sanity-check non-zero + finite
    const km = approxRouteKm(
      [
        { lat: 13.05, lng: 80.21 },
        { lat: 13.06, lng: 80.22 },
      ],
      { lat: 13.04, lng: 80.2 },
    );
    expect(km).toBeGreaterThan(0);
    expect(km).toBeLessThan(10);
  });
});

describe("constants", () => {
  it("waypoint limit is 9 and stops-per-url is 11", () => {
    expect(MAPS_WAYPOINT_LIMIT).toBe(9);
    expect(MAPS_STOPS_PER_URL).toBe(11);
  });
});
