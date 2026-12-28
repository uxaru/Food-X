/**
 * Pins the per-rider fold behind the Delivery → Payment tab.
 *
 * The Payment tab now lists assigned (undelivered) stops alongside delivered
 * ones so a half-finished round stops looking complete. That is only safe while
 * the money rules hold, and this fixture is built to break loudly if they slip:
 *
 *   1. an assigned stop counts toward `assigned`, never `deliveries`
 *   2. money counts wherever it was recorded, delivered or not — a stop can be
 *      paid at the door and left unmarked, which is how 2,242 stops came to
 *      carry ₹4.88 lakh while reading "never delivered"
 *   3. per-order `cash` / `upi` stay truthful, so the sheet can label a prepaid
 *      stop as prepaid rather than "to collect"
 *   4. pending is cash_collected − handed_over, floored at zero
 *   5. a rider with only assigned stops still appears, holding nothing
 */
import { describe, expect, it } from "vitest";
import { buildRiderSettlements, type HandoverReceipt } from "./handovers";
import type { DeliveryStatus, PaymentStatus } from "./types";

type Order = Parameters<typeof buildRiderSettlements>[0][number];

function order(
  id: string,
  rider_id: string,
  delivery_status: DeliveryStatus,
  total: number,
  payment_status: PaymentStatus = "cod",
): Order {
  return {
    id,
    order_no: `DL${id}`,
    menu_id: "m1",
    total,
    rider_id,
    payment_status,
    delivery_status,
    customers: { name: `Cust ${id}` },
  };
}

const riders = [
  { id: "r1", name: "Anbukarasi", phone: "9000000017" },
  { id: "r2", name: "Karthick", phone: "9000000015" },
];

const orders: Order[] = [
  order("o1", "r1", "delivered", 180), // cash 180
  order("o2", "r1", "delivered", 165), // cash 165
  order("o3", "r1", "queued", 465, "paid"), // rule 2: PREPAID but not delivered
  order("o4", "r1", "out", 200), // rule 1: out for delivery, no money
  order("o5", "r2", "queued", 300), // rule 5: r2 has delivered nothing
];

const cashByOrder = new Map([
  ["o1", 180],
  ["o2", 165],
]);
const upiByOrder = new Map([["o3", 465]]);

const receipts = new Map<string, HandoverReceipt[]>([
  [
    "r1",
    [{ id: "h1", amount: 100, reason: "Change kept", note: null, received_at: "2026-08-16T10:00:00Z", confirmed_at: null, confirmed_by: null, method: null }],
  ],
]);

const menuTitle = new Map([["m1", "August 16th Lunch"]]);

describe("buildRiderSettlements", () => {
  const rows = buildRiderSettlements(orders, riders, cashByOrder, upiByOrder, receipts, menuTitle);
  const r1 = rows.find((r) => r.rider_id === "r1")!;
  const r2 = rows.find((r) => r.rider_id === "r2")!;

  it("counts delivered and assigned stops separately", () => {
    expect(r1.deliveries).toBe(2);
    expect(r1.assigned).toBe(2); // queued + out
    expect(r1.orders).toHaveLength(4); // every stop is listed
  });

  it("counts money on an undelivered stop, matching the summary view", () => {
    // o3 was paid ₹465 online while still queued. Excluding it made a day
    // disagree with the 30-day card sitting above it.
    expect(r1.upi_collected).toBe(465);
    expect(r1.cash_collected).toBe(345); // no cash on the queued stops
  });

  it("still reports the prepaid amount on the order itself", () => {
    const prepaid = r1.orders.find((o) => o.id === "o3")!;
    expect(prepaid.upi).toBe(465);
    expect(prepaid.delivery_status).toBe("queued");
    expect(prepaid.mode).toBe("UPI");
  });

  it("derives pending from delivered cash minus handovers", () => {
    expect(r1.handed_over).toBe(100);
    expect(r1.pending).toBe(245); // 345 - 100
    expect(r1.last_reason).toBe("Change kept");
  });

  it("never lets pending go negative", () => {
    const over = new Map<string, HandoverReceipt[]>([
      ["r1", [{ id: "h2", amount: 900, reason: null, note: null, received_at: "2026-08-16T10:00:00Z", confirmed_at: null, confirmed_by: null, method: null }]],
    ]);
    const [row] = buildRiderSettlements(
      orders.filter((o) => o.rider_id === "r1"),
      riders,
      cashByOrder,
      upiByOrder,
      over,
      menuTitle,
    );
    expect(row.pending).toBe(0);
  });

  it("lists a rider whose stops are all still out, holding nothing", () => {
    expect(r2.deliveries).toBe(0);
    expect(r2.assigned).toBe(1);
    expect(r2.cash_collected).toBe(0);
    expect(r2.pending).toBe(0);
  });

  it("labels every stop with its campaign", () => {
    expect(new Set(rows.flatMap((r) => r.orders.map((o) => o.campaign)))).toEqual(
      new Set(["August 16th Lunch"]),
    );
  });
});
