import { describe, it, expect } from "vitest";
import { resolveDeliveryFee, resolveDeliveryFeeWithGeo } from "./deliveryFee";
import { DEFAULT_DELIVERY_FEE } from "./constants";

const pincodeFees = { "600001": 20, "600042": 40, "600119": 50 };

describe("resolveDeliveryFee", () => {
  it("uses customer override when present (over pincode and default)", () => {
    expect(
      resolveDeliveryFee({ customerOverride: 25, pincodeFees, pincode: "600042" }),
    ).toBe(25);
  });

  it("zero override is honored (free delivery)", () => {
    expect(
      resolveDeliveryFee({ customerOverride: 0, pincodeFees, pincode: "600042" }),
    ).toBe(0);
  });

  it("falls back to pincode fee when override is null", () => {
    expect(
      resolveDeliveryFee({ customerOverride: null, pincodeFees, pincode: "600042" }),
    ).toBe(40);
  });

  it("is free (₹0) when the pincode isn't in the table", () => {
    expect(
      resolveDeliveryFee({ customerOverride: null, pincodeFees, pincode: "999999" }),
    ).toBe(0);
  });

  it("is free when pincode is null/undefined", () => {
    expect(resolveDeliveryFee({ customerOverride: null, pincodeFees, pincode: null })).toBe(0);
    expect(resolveDeliveryFee({ customerOverride: null, pincodeFees, pincode: undefined })).toBe(0);
  });

  it("override has priority even when pincode is unknown", () => {
    expect(
      resolveDeliveryFee({ customerOverride: 99, pincodeFees, pincode: "999999" }),
    ).toBe(99);
  });
});

describe("resolveDeliveryFeeWithGeo", () => {
  const store = { lat: 12.972442, lng: 80.220123 }; // Tambaram-ish
  const nearby = { lat: 12.9750, lng: 80.2210 }; // ~0.3 km
  const wellOutOfRadius = { lat: 13.0827, lng: 80.2707 }; // ~16 km

  it("override wins over everything", () => {
    const r = resolveDeliveryFeeWithGeo({
      customerOverride: 25,
      pincodeFees: { "600045": 60 },
      pincode: "600045",
      destination: wellOutOfRadius,
      store,
    });
    expect(r.amount).toBe(25);
    expect(r.source).toBe("override");
    expect(r.handledByInhouseRider).toBe(true);
  });

  it("pincode table wins over distance when override missing", () => {
    const r = resolveDeliveryFeeWithGeo({
      customerOverride: null,
      pincodeFees: { "600045": 60 },
      pincode: "600045",
      destination: wellOutOfRadius,
      store,
    });
    expect(r.amount).toBe(60);
    expect(r.source).toBe("pincode");
  });

  it("free (₹0) for unknown pincode, nearby (distance ignored)", () => {
    const r = resolveDeliveryFeeWithGeo({
      customerOverride: null,
      pincodeFees: {},
      pincode: "999999",
      destination: nearby,
      store,
    });
    expect(r.amount).toBe(0);
    expect(r.amount).toBe(DEFAULT_DELIVERY_FEE);
    expect(r.handledByInhouseRider).toBe(true);
  });

  it("free (₹0) regardless of distance (distance pricing removed)", () => {
    const r = resolveDeliveryFeeWithGeo({
      customerOverride: null,
      pincodeFees: {},
      pincode: "999999",
      destination: wellOutOfRadius,
      store,
    });
    expect(r.amount).toBe(0);
    expect(r.handledByInhouseRider).toBe(true);
  });

  it("free when neither pincode nor coords are usable (never blocks the order)", () => {
    const r = resolveDeliveryFeeWithGeo({
      customerOverride: null,
      pincodeFees: {},
      pincode: null,
      destination: null,
      store,
    });
    expect(r.amount).toBe(0);
    expect(r.handledByInhouseRider).toBe(true);
  });

  it("respects pincode table even for far-zone destinations (admin's manual rate wins)", () => {
    const r = resolveDeliveryFeeWithGeo({
      customerOverride: null,
      pincodeFees: { "888888": 90 },
      pincode: "888888",
      destination: wellOutOfRadius,
      store,
    });
    expect(r.amount).toBe(90);
    expect(r.source).toBe("pincode");
    expect(r.handledByInhouseRider).toBe(true);
  });
});
