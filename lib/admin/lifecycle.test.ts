import { describe, it, expect } from "vitest";
import {
  summarizeCampaignPayments,
  summarizeLifecycle,
  summarizeMenuFunnel,
} from "./lifecycle";
import type { OrderRow } from "@/lib/db/ops";

function order(over: Partial<OrderRow>): OrderRow {
  return {
    id: "o1",
    order_no: "FX26001",
    customer_id: "c1",
    menu_id: "m1",
    meal_date: "2026-05-01",
    meal_type: "lunch",
    delivery_address: "addr",
    pincode: "600001",
    subtotal: 100,
    delivery_fee: 40,
    total: 140,
    payment_status: "pending",
    payment_term_snapshot: "prepaid",
    rider_id: null,
    rider_override: false,
    delivery_status: "queued",
    delivery_method: "home_inhouse",
    cancel_reason: null,
    canceled_at: null,
    collected_amount: null,
    promised_amount: null,
    promise_date: null,
    delivery_note: null,
    upi_utr: null,
    upi_screenshot_path: null,
    vpa: null,
    source: "customer",
    created_at: "2026-05-01T08:00:00Z",
    customer: { id: "c1", name: "A", phone: "9999999999" },
    rider: null,
    items: [],
    ...over,
  };
}

describe("summarizeLifecycle", () => {
  it("counts an empty list to zeros", () => {
    const r = summarizeLifecycle([]);
    expect(r.placed).toBe(0);
    expect(r.queued + r.out + r.delivered + r.canceled).toBe(0);
    expect(r.collected).toBe(0);
    expect(r.byCancelReason.customer).toBe(0);
  });

  it("buckets orders by delivery_status", () => {
    const r = summarizeLifecycle([
      order({ delivery_status: "queued" }),
      order({ delivery_status: "queued" }),
      order({ delivery_status: "out" }),
      order({ delivery_status: "delivered", total: 200 }),
      order({ delivery_status: "canceled", cancel_reason: "stockout" }),
    ]);
    expect(r.placed).toBe(5);
    expect(r.queued).toBe(2);
    expect(r.out).toBe(1);
    expect(r.delivered).toBe(1);
    expect(r.canceled).toBe(1);
    expect(r.grossDelivered).toBe(200);
    expect(r.byCancelReason.stockout).toBe(1);
    expect(r.byCancelReason.customer).toBe(0);
  });

  it("sums collected revenue from paid orders", () => {
    const r = summarizeLifecycle([
      order({ payment_status: "paid", total: 100 }),
      order({ payment_status: "paid", total: 250 }),
      order({ payment_status: "pending", total: 80 }),
    ]);
    expect(r.paid).toBe(2);
    expect(r.collected).toBe(350);
  });

  it("counts unassigned orders excluding canceled", () => {
    const r = summarizeLifecycle([
      order({ rider_id: null, delivery_status: "queued" }),
      order({ rider_id: null, delivery_status: "canceled" }),
      order({ rider_id: "r1", delivery_status: "out" }),
    ]);
    expect(r.unassigned).toBe(1);
  });

  it("counts UTRs awaiting verification", () => {
    const r = summarizeLifecycle([
      order({ payment_status: "pending", upi_utr: "ABC123" }),
      order({ payment_status: "pending", upi_utr: null }),
      order({ payment_status: "paid", upi_utr: "XYZ" }),
    ]);
    expect(r.pendingUtr).toBe(1);
  });
});

describe("summarizeMenuFunnel", () => {
  it("returns zeros for an empty list", () => {
    const f = summarizeMenuFunnel([]);
    expect(f).toEqual({
      received: 0,
      inKitchen: 0,
      riderAssigned: 0,
      onTheWay: 0,
      delivered: 0,
      paidAmount: 0,
      grossAmount: 0,
      pickupActive: 0,
      partnerActive: 0,
    });
  });

  it("tallies pickup and partner orders separately from rider stages", () => {
    const f = summarizeMenuFunnel([
      order({ delivery_method: "pickup", delivery_status: "queued" }),
      order({ delivery_method: "pickup", delivery_status: "delivered" }),
      order({ delivery_method: "home_partner", delivery_status: "out" }),
      order({ delivery_method: "home_inhouse", delivery_status: "out", rider_id: "r1" }),
    ]);
    expect(f.pickupActive).toBe(1); // only the queued pickup; delivered doesn't count
    expect(f.partnerActive).toBe(1);
    expect(f.riderAssigned).toBe(1); // only the home_inhouse with rider
    expect(f.onTheWay).toBe(1); // only the home_inhouse out
  });

  it("excludes canceled orders from every stage except received", () => {
    const f = summarizeMenuFunnel([
      order({ delivery_status: "queued", total: 100 }),
      order({ delivery_status: "canceled", total: 100 }),
      order({ delivery_status: "delivered", total: 200 }),
    ]);
    expect(f.received).toBe(3);
    expect(f.inKitchen).toBe(2);
    expect(f.delivered).toBe(1);
    expect(f.grossAmount).toBe(300); // canceled excluded
  });

  it("produces a strictly non-increasing funnel for typical lifecycle progression", () => {
    const f = summarizeMenuFunnel([
      order({ delivery_status: "queued", rider_id: null }),
      order({ delivery_status: "queued", rider_id: "r1" }),
      order({ delivery_status: "out", rider_id: "r1" }),
      order({ delivery_status: "delivered", rider_id: "r1", payment_status: "paid", total: 150 }),
      order({ delivery_status: "delivered", rider_id: "r2", payment_status: "paid", total: 250 }),
      order({ delivery_status: "canceled" }),
    ]);
    expect(f.received).toBe(6);
    expect(f.inKitchen).toBe(5);
    expect(f.riderAssigned).toBe(4);
    expect(f.onTheWay).toBe(3);
    expect(f.delivered).toBe(2);
    expect(f.paidAmount).toBe(400);
    // each stage <= prior
    expect(f.received).toBeGreaterThanOrEqual(f.inKitchen);
    expect(f.inKitchen).toBeGreaterThanOrEqual(f.riderAssigned);
    expect(f.riderAssigned).toBeGreaterThanOrEqual(f.onTheWay);
    expect(f.onTheWay).toBeGreaterThanOrEqual(f.delivered);
  });

  it("counts paidAmount only on paid orders, separate from delivered", () => {
    const f = summarizeMenuFunnel([
      order({ delivery_status: "queued", payment_status: "paid", total: 100 }),
      order({ delivery_status: "delivered", payment_status: "pending", total: 200 }),
    ]);
    expect(f.paidAmount).toBe(100);
    expect(f.grossAmount).toBe(300);
  });
});

describe("summarizeCampaignPayments", () => {
  it("returns zeros when there are no orders", () => {
    const r = summarizeCampaignPayments([], []);
    expect(r).toEqual({
      cashCollected: 0,
      upiVerified: 0,
      outstanding: 0,
      grossAmount: 0,
    });
  });

  it("partitions gross into cash + upi + outstanding", () => {
    const A = order({ id: "A", payment_term_snapshot: "prepaid", payment_status: "paid", total: 100 });
    const B = order({
      id: "B",
      payment_term_snapshot: "cod",
      payment_status: "cod",
      delivery_status: "delivered",
      total: 100,
    });
    const C = order({
      id: "C",
      payment_term_snapshot: "cod",
      payment_status: "paid",
      delivery_status: "delivered",
      total: 100,
    });
    const D = order({
      id: "D",
      payment_term_snapshot: "prepaid",
      payment_status: "pending",
      total: 100,
    });
    const r = summarizeCampaignPayments(
      [A, B, C, D],
      [
        { order_id: "B", amount: 100, method: "cash" },
        { order_id: "C", amount: 100, method: "cash" },
      ],
    );
    expect(r.grossAmount).toBe(400);
    expect(r.cashCollected).toBe(200); // B + C
    expect(r.upiVerified).toBe(100); // A only (C's paid total is offset by its cash)
    expect(r.outstanding).toBe(100); // D
    expect(r.cashCollected + r.upiVerified + r.outstanding).toBe(r.grossAmount);
  });

  it("excludes canceled orders from gross and any payment bucket", () => {
    const r = summarizeCampaignPayments(
      [
        order({ id: "X", delivery_status: "canceled", total: 500 }),
        order({
          id: "Y",
          payment_term_snapshot: "prepaid",
          payment_status: "paid",
          total: 100,
        }),
      ],
      [{ order_id: "X", amount: 500, method: "cash" }],
    );
    expect(r.grossAmount).toBe(100);
    expect(r.cashCollected).toBe(0); // canceled order's cash row excluded
    expect(r.upiVerified).toBe(100);
    expect(r.outstanding).toBe(0);
  });

  it("handles partial cash collection on a delivered COD order", () => {
    const r = summarizeCampaignPayments(
      [
        order({
          id: "P",
          payment_term_snapshot: "cod",
          payment_status: "cod",
          delivery_status: "delivered",
          total: 200,
        }),
      ],
      [{ order_id: "P", amount: 80, method: "cash" }],
    );
    expect(r.cashCollected).toBe(80);
    expect(r.upiVerified).toBe(0);
    expect(r.outstanding).toBe(120);
  });
});
