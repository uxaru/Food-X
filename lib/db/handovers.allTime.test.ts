/**
 * Pins the per-rider fold behind the summary view on the day strip.
 *
 * Its rows sit directly under the every-day overview card, which is computed by
 * a completely different path (`settlement_overview()`, migration 0032/0037).
 * If the two drift the screen contradicts itself, so this fixture targets the
 * rules that make them agree:
 *
 *   1. pending is summed per (rider, day) — over-remitting on one day must NOT
 *      cancel what is owed on another
 *   2. handed_over is capped at that day's cash, so an over-remit cannot show
 *      more handed over than was collected
 *   3. money counts wherever it was recorded — a stop can be paid and still be
 *      queued (72 such orders, Rs 12,818) — while deliveries/assigned still
 *      split on delivery status
 *   4. the per-day breakdown reconciles with the rider totals
 *   5. a rider with stops but no payments still appears, owing nothing
 */
import { describe, expect, it } from "vitest";
import { foldSettlements } from "./handovers";

type Stop = Parameters<typeof foldSettlements>[0][number];
type Pay = Parameters<typeof foldSettlements>[1][number];
type Hand = Parameters<typeof foldSettlements>[2][number];

const riders = [
  { id: "r1", name: "Chandramouli", phone: "9000000011" },
  { id: "r2", name: "Ramesh", phone: "9000000016" },
];

const stops: Stop[] = [
  { id: "o1", meal_date: "2026-08-01", rider_id: "r1", delivery_status: "delivered" },
  { id: "o2", meal_date: "2026-08-02", rider_id: "r1", delivery_status: "delivered" },
  { id: "o3", meal_date: "2026-08-02", rider_id: "r1", delivery_status: "queued" }, // rule 3
  { id: "o4", meal_date: "2026-08-01", rider_id: "r2", delivery_status: "delivered" },
];

const pays: Pay[] = [
  { order_id: "o1", amount: 500, method: "cash" },
  { order_id: "o2", amount: 300, method: "cash" },
  { order_id: "o3", amount: 250, method: "upi" }, // prepaid, undelivered -> ignored
  { order_id: "o4", amount: 400, method: "upi" },
  { order_id: null, amount: 99, method: "cash" }, // orphan
];

// r1 over-remits Saturday (600 against 500 collected) and pays nothing Sunday.
const handovers: Hand[] = [
  {
    id: "h1",
    rider_id: "r1",
    meal_date: "2026-08-01",
    amount: 600,
    reason: null,
    note: null,
    received_at: "2026-08-01T18:00:00Z",
    confirmed_at: null,
    confirmed_by: null,
    method: null,
  },
];

describe("foldSettlements", () => {
  const rows = foldSettlements(stops, pays, handovers, riders);
  const r1 = rows.find((r) => r.rider_id === "r1")!;
  const r2 = rows.find((r) => r.rider_id === "r2")!;

  it("sums pending per day rather than from the lifetime totals", () => {
    // Naive maths would be 800 cash − 600 handed = 200 owed. The truth is 300:
    // Saturday is square (the extra 100 is not credit) and Sunday is untouched.
    expect(r1.cash_collected).toBe(800);
    expect(r1.pending).toBe(300);
  });

  it("never reports more handed over than was collected that day", () => {
    expect(r1.handed_over).toBe(500); // capped at Saturday's 500, not 600
  });

  it("splits deliveries from assigned but still counts their money", () => {
    expect(r1.deliveries).toBe(2);
    expect(r1.assigned).toBe(1);
    // o3 was paid Rs 250 online and never marked delivered. Excluding it made
    // this screen report less than the admin Payments card for the same rider.
    expect(r1.upi_collected).toBe(250);
  });

  it("breaks the rider down per day, reconciling with the totals", () => {
    expect(r1.days).toEqual([
      {
        date: "2026-08-02",
        deliveries: 1,
        assigned: 1,
        cash: 300,
        handed: 0,
        pending: 300,
        // Collected but never handed over — the chain stops at the first mark.
        stage: { collected: true, handed: false, confirmed: false },
      },
      {
        date: "2026-08-01",
        deliveries: 1,
        assigned: 0,
        cash: 500,
        handed: 500,
        pending: 0,
        // Handed over in full, but no admin has signed it off yet.
        stage: { collected: true, handed: true, confirmed: false },
      },
    ]);
    const days = r1.days!;
    expect(days.reduce((s, d) => s + d.cash, 0)).toBe(r1.cash_collected);
    expect(days.reduce((s, d) => s + d.pending, 0)).toBe(r1.pending);
    expect(days.reduce((s, d) => s + d.deliveries, 0)).toBe(r1.deliveries);
  });

  it("lists a rider who collected only online, owing nothing", () => {
    expect(r2.upi_collected).toBe(400);
    expect(r2.cash_collected).toBe(0);
    expect(r2.pending).toBe(0);
    expect(r2.days).toHaveLength(1);
  });

  it("ships no per-order detail — the payload is per rider and per day", () => {
    expect(rows.every((r) => r.orders.length === 0)).toBe(true);
  });
});
