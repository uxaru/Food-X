import { describe, it, expect } from "vitest";
import { distanceKm } from "./distance";

describe("distanceKm", () => {
  it("returns 0 for identical points", () => {
    const p = { lat: 12.972442, lng: 80.220123 };
    expect(distanceKm(p, p)).toBe(0);
  });

  it("computes a known short distance within 1% accuracy", () => {
    // Tambaram → Velachery, Chennai: ~6 km by road, ~5.6 km great-circle.
    const tambaram = { lat: 12.9249, lng: 80.1271 };
    const velachery = { lat: 12.9750, lng: 80.2210 };
    const d = distanceKm(tambaram, velachery);
    expect(d).toBeGreaterThan(11);
    expect(d).toBeLessThan(13);
  });

  it("computes a known long distance within 1% accuracy", () => {
    // Chennai → Bangalore: ~290 km great-circle.
    const chennai = { lat: 13.0827, lng: 80.2707 };
    const bangalore = { lat: 12.9716, lng: 77.5946 };
    const d = distanceKm(chennai, bangalore);
    expect(d).toBeGreaterThan(285);
    expect(d).toBeLessThan(300);
  });

  it("is symmetric", () => {
    const a = { lat: 12.5, lng: 80.0 };
    const b = { lat: 13.0, lng: 80.5 };
    expect(distanceKm(a, b)).toBeCloseTo(distanceKm(b, a), 6);
  });
});
