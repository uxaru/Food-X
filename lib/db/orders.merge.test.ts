import { describe, it, expect } from "vitest";
import { mergeOrderLines } from "./orders";

const dish = (dish_id: string, label: string, quantity: number, unit_price: number) => ({
  dish_id,
  combo_id: null,
  label,
  quantity,
  unit_price,
});

const combo = (combo_id: string, label: string, quantity: number, unit_price: number) => ({
  dish_id: null,
  combo_id,
  label,
  quantity,
  unit_price,
});

describe("merging a second cart into an existing order", () => {
  it("keeps what was already ordered", () => {
    // The bug: a customer who ordered chapati and then came back for rasam saw
    // the chapati vanish, because the second cart REPLACED the order's lines.
    const merged = mergeOrderLines([dish("d1", "Chapati", 1, 80)], [dish("d2", "Rasam", 1, 40)]);

    expect(merged.map((l) => l.label)).toEqual(["Chapati", "Rasam"]);
    expect(merged.reduce((s, l) => s + l.unit_price * l.quantity, 0)).toBe(120);
  });

  it("adds the quantity when the same dish is ordered again", () => {
    // One dish must be one row on the bill, not the same name printed twice.
    const merged = mergeOrderLines([dish("d1", "Chapati", 1, 80)], [dish("d1", "Chapati", 2, 80)]);

    expect(merged).toHaveLength(1);
    expect(merged[0].quantity).toBe(3);
  });

  it("tells a combo apart from a dish that shares its position", () => {
    // Keyed on dish_id OR combo_id — a null dish_id must not collide with
    // another null dish_id and silently fold two different combos together.
    const merged = mergeOrderLines(
      [combo("c1", "Lunch combo", 1, 150)],
      [combo("c2", "Dinner combo", 1, 170)],
    );

    expect(merged).toHaveLength(2);
    expect(merged.map((l) => l.combo_id)).toEqual(["c1", "c2"]);
  });

  it("charges today's price for a dish that is on both carts", () => {
    // One dish, one price, one bill — and it is the price the customer was
    // just shown rather than a stale one from the earlier order.
    const merged = mergeOrderLines([dish("d1", "Chapati", 1, 80)], [dish("d1", "Chapati", 1, 90)]);

    expect(merged[0].unit_price).toBe(90);
    expect(merged[0].quantity).toBe(2);
  });

  it("does not mutate the lines it was given", () => {
    // createOrder reuses `resolvedLines` for the non-merge path, so merging
    // must not reach back and change them.
    const existing = [dish("d1", "Chapati", 1, 80)];
    const incoming = [dish("d1", "Chapati", 2, 80)];
    mergeOrderLines(existing, incoming);

    expect(existing[0].quantity).toBe(1);
    expect(incoming[0].quantity).toBe(2);
  });

  it("is just the cart when there is nothing to merge into", () => {
    const merged = mergeOrderLines([], [dish("d1", "Chapati", 1, 80)]);
    expect(merged).toEqual([dish("d1", "Chapati", 1, 80)]);
  });
});
