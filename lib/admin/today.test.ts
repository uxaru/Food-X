import { describe, it, expect } from "vitest";
import { stageOf, summarizeStages, ordersPerDish } from "./today";
import type { OrderRow } from "@/lib/db/ops";

function order(over: Partial<OrderRow> = {}): OrderRow {
  return {
    id: Math.random().toString(36).slice(2),
    order_no: "DL1", customer_id: "c1", menu_id: "m1", meal_date: "2026-08-04",
    meal_type: "lunch", delivery_address: "a", pincode: "600001",
    subtotal: 100, delivery_fee: 0, total: 100,
    payment_status: "cod", payment_term_snapshot: "cod",
    rider_id: null, rider_override: false,
    delivery_status: "queued", delivery_method: "home_inhouse",
    cancel_reason: null, canceled_at: null, collected_amount: null,
    promised_amount: null, promise_date: null, delivery_note: null,
    upi_utr: null, upi_screenshot_path: null, vpa: null, source: "customer",
    created_at: "2026-08-04T04:00:00Z",
    customer: { id: "c1", name: "N", phone: "9" }, rider: null,
    items: [{ dish_id: "d1", combo_id: null, label: "X", quantity: 1, unit_price: 100 }],
    ...over,
  } as OrderRow;
}

describe("today dashboard stages", () => {
  it("puts every order in exactly one stage, and they sum to the total", () => {
    // The whole point of the redesign: the bar can never disagree with the rows.
    const orders = [
      order({ delivery_status: "delivered" }),
      order({ delivery_method: "pickup" }),
      order({ delivery_method: "home_partner" }),
      order({ rider_id: "r1" }),
      order(),                                   // in the kitchen
      order({ delivery_status: "canceled" }),    // belongs to no stage
    ];
    const s = summarizeStages(orders);
    expect(s.inKitchen + s.pickupQueue + s.withPartner + s.withRider + s.delivered).toBe(s.total);
    expect(s.total).toBe(5); // cancelled excluded
    expect(s).toMatchObject({ delivered: 1, pickupQueue: 1, withPartner: 1, withRider: 1, inKitchen: 1 });
  });

  it("delivered wins over every other attribute", () => {
    // A delivered pickup order is Delivered, not still in the pickup queue.
    expect(stageOf(order({ delivery_status: "delivered", delivery_method: "pickup", rider_id: "r1" })))
      .toBe("delivered");
  });

  it("tracks the oldest waiting pickup order", () => {
    const s = summarizeStages([
      order({ delivery_method: "pickup", created_at: "2026-08-04T06:00:00Z" }),
      order({ delivery_method: "pickup", created_at: "2026-08-04T05:00:00Z" }),
      order({ delivery_method: "pickup", created_at: "2026-08-04T04:00:00Z", delivery_status: "delivered" }),
    ]);
    expect(s.pickupOldest).toBe("2026-08-04T05:00:00Z"); // delivered one ignored
  });

  it("counts an order once per dish even if the dish appears twice", () => {
    const counts = ordersPerDish([
      order({ items: [
        { dish_id: "d1", combo_id: null, label: "X", quantity: 1, unit_price: 10 },
        { dish_id: "d1", combo_id: null, label: "X", quantity: 2, unit_price: 10 },
        { dish_id: "d2", combo_id: null, label: "Y", quantity: 1, unit_price: 10 },
      ] } as Partial<OrderRow>),
      order({ delivery_status: "canceled" }),  // cancelled must not count
    ]);
    expect(counts).toEqual({ d1: 1, d2: 1 });
  });
});
