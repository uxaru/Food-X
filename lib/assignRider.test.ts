import { describe, it, expect } from "vitest";
import { assignRiders, type AssignOrder } from "./assignRider";

const mkOrder = (id: string, customerId: string, pincode: string | null = null): AssignOrder => ({
  id,
  customerId,
  pincode,
  currentRiderId: null,
  overrideSticky: false,
});

describe("assignRiders", () => {
  it("respects sticky overrides — never reassigns them", () => {
    const orders: AssignOrder[] = [
      { ...mkOrder("o1", "c1", "600001"), currentRiderId: "rA", overrideSticky: true },
      mkOrder("o2", "c2", "600001"),
    ];
    const out = assignRiders({
      orders,
      availableRiderIds: ["rB"], // rA is unavailable today, but override is sticky
      customerPreferredRider: {},
      pincodeDefaultRider: {},
    });
    expect(out.find((a) => a.orderId === "o1")?.riderId).toBe("rA");
    expect(out.find((a) => a.orderId === "o2")?.riderId).toBe("rB");
  });

  it("uses customer preferred rider when available", () => {
    const out = assignRiders({
      orders: [mkOrder("o1", "c1", "600001")],
      availableRiderIds: ["rA", "rB"],
      customerPreferredRider: { c1: "rB" },
      pincodeDefaultRider: { "600001": "rA" },
    });
    expect(out[0]?.riderId).toBe("rB");
  });

  it("falls back to pincode default when preferred rider is unavailable", () => {
    const out = assignRiders({
      orders: [mkOrder("o1", "c1", "600001")],
      availableRiderIds: ["rA"], // rB is off
      customerPreferredRider: { c1: "rB" },
      pincodeDefaultRider: { "600001": "rA" },
    });
    expect(out[0]?.riderId).toBe("rA");
  });

  it("falls back to round-robin when neither preferred nor pincode default is available", () => {
    const orders = [mkOrder("o1", "c1"), mkOrder("o2", "c2"), mkOrder("o3", "c3")];
    const out = assignRiders({
      orders,
      availableRiderIds: ["rA", "rB"],
      customerPreferredRider: {},
      pincodeDefaultRider: {},
    });
    const counts: Record<string, number> = {};
    for (const a of out) {
      if (a.riderId) counts[a.riderId] = (counts[a.riderId] ?? 0) + 1;
    }
    // Should distribute 2-1 or 1-2 between rA and rB
    expect(Math.abs((counts.rA ?? 0) - (counts.rB ?? 0))).toBeLessThanOrEqual(1);
    expect((counts.rA ?? 0) + (counts.rB ?? 0)).toBe(3);
  });

  it("returns null rider when no riders are available", () => {
    const out = assignRiders({
      orders: [mkOrder("o1", "c1", "600001")],
      availableRiderIds: [],
      customerPreferredRider: { c1: "rA" },
      pincodeDefaultRider: { "600001": "rA" },
    });
    expect(out[0]?.riderId).toBeNull();
  });

  it("includes sticky-override load in round-robin balance", () => {
    // o1 sticky to rA, then 3 more orders to distribute. rA already has 1 stop.
    const orders: AssignOrder[] = [
      { ...mkOrder("o1", "c1"), currentRiderId: "rA", overrideSticky: true },
      mkOrder("o2", "c2"),
      mkOrder("o3", "c3"),
      mkOrder("o4", "c4"),
    ];
    const out = assignRiders({
      orders,
      availableRiderIds: ["rA", "rB"],
      customerPreferredRider: {},
      pincodeDefaultRider: {},
    });
    const counts: Record<string, number> = {};
    for (const a of out) {
      if (a.riderId) counts[a.riderId] = (counts[a.riderId] ?? 0) + 1;
    }
    // Total 4. rA already has 1 sticky → rB should get 2 of the next 3.
    expect(counts.rA).toBe(2);
    expect(counts.rB).toBe(2);
  });
});
