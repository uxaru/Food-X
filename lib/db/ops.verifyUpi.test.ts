/**
 * Pins the gate on `verifyRiderUpiPayments`.
 *
 * The rule it enforces: 'paid' means somebody checked the money arrived. A rider
 * confirming a door UPI payment cannot assert that — they have no proof photo
 * and nobody has read the VPA statement — so `riderMarkUpiPaid` stops at
 * 'received' and this is the only thing that finishes the job.
 *
 * The two ways that could go wrong, and why each is a real risk:
 *
 *   - Verifying a CASH 'received' order. Cash and door UPI now share a status,
 *     and cash is settled by a physical handover instead. Letting it through
 *     here would mark the order paid while the notes are still in the rider's
 *     bag, and the handover would then find nothing left to settle.
 *   - Verifying an order with no UPI payment behind it. That is not a
 *     verification of anything, it is inventing a settlement.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

type Order = { id: string; total: number; payment_status: string };
type Payment = { order_id: string; amount: number; method: string };

const state: {
  orders: Order[];
  payments: Payment[];
  /** ids the UPDATE actually matched, and the guard it carried. */
  updated: { ids: string[]; patch: Record<string, unknown>; guard: string | null };
} = { orders: [], payments: [], updated: { ids: [], patch: {}, guard: null } };

function table(name: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q: any = {};
  let patch: Record<string, unknown> | null = null;
  let ids: string[] = [];
  let guard: string | null = null;
  q.select = () => q;
  q.update = (p: Record<string, unknown>) => {
    patch = p;
    return q;
  };
  q.eq = (_c: string, v: string) => {
    guard = v;
    return q;
  };
  q.in = (_c: string, batch: string[]) => {
    ids = batch;
    return q;
  };
  // Both reads and the update are plain awaits on the builder, so settling here
  // covers every call shape the function uses.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  q.then = (res: any, rej: any) => {
    if (patch) {
      state.updated = { ids, patch, guard };
      return Promise.resolve({ error: null }).then(res, rej);
    }
    const data =
      name === "orders"
        ? state.orders.filter((o) => ids.includes(o.id))
        : state.payments.filter((p) => ids.includes(p.order_id));
    return Promise.resolve({ data, error: null }).then(res, rej);
  };
  return q;
}

vi.mock("../supabase/server", () => ({
  supabaseAdmin: () => ({ from: (t: string) => table(t) }),
}));

const { verifyRiderUpiPayments } = await import("./ops");

beforeEach(() => {
  state.orders = [];
  state.payments = [];
  state.updated = { ids: [], patch: {}, guard: null };
});

describe("verifyRiderUpiPayments", () => {
  it("verifies a door UPI collection sitting at 'received'", async () => {
    state.orders = [{ id: "a", total: 300, payment_status: "received" }];
    state.payments = [{ order_id: "a", amount: 300, method: "upi" }];
    const r = await verifyRiderUpiPayments({ order_ids: ["a"] });
    expect(r.verified).toBe(1);
    expect(r.amount).toBe(300);
    expect(r.skipped).toEqual([]);
    expect(state.updated.ids).toEqual(["a"]);
    expect(state.updated.patch).toEqual({ payment_status: "paid" });
    // The write re-checks the status it read, so a stale screen cannot verify an
    // order that moved on in between.
    expect(state.updated.guard).toBe("received");
  });

  it("refuses a cash order — those are settled by the handover", async () => {
    state.orders = [{ id: "a", total: 300, payment_status: "received" }];
    state.payments = [{ order_id: "a", amount: 300, method: "cash" }];
    const r = await verifyRiderUpiPayments({ order_ids: ["a"] });
    expect(r.verified).toBe(0);
    expect(r.skipped).toEqual([{ order_id: "a", reason: "has_cash" }]);
    expect(state.updated.ids).toEqual([]);
  });

  it("refuses an order with no payment recorded against it", async () => {
    state.orders = [{ id: "a", total: 300, payment_status: "received" }];
    const r = await verifyRiderUpiPayments({ order_ids: ["a"] });
    expect(r.verified).toBe(0);
    expect(r.skipped).toEqual([{ order_id: "a", reason: "no_upi_payment" }]);
  });

  it("skips anything not sitting at 'received'", async () => {
    state.orders = [
      { id: "paid", total: 100, payment_status: "paid" },
      { id: "pend", total: 100, payment_status: "pending" },
      { id: "tab", total: 100, payment_status: "monthly" },
    ];
    state.payments = [{ order_id: "paid", amount: 100, method: "upi" }];
    const r = await verifyRiderUpiPayments({ order_ids: ["paid", "pend", "tab"] });
    expect(r.verified).toBe(0);
    expect(r.skipped.map((s) => s.reason)).toEqual([
      "not_received",
      "not_received",
      "not_received",
    ]);
  });

  it("verifies only the clean ones out of a mixed batch", async () => {
    state.orders = [
      { id: "upi", total: 300, payment_status: "received" },
      { id: "cash", total: 200, payment_status: "received" },
      { id: "done", total: 100, payment_status: "paid" },
    ];
    state.payments = [
      { order_id: "upi", amount: 300, method: "upi" },
      { order_id: "cash", amount: 200, method: "cash" },
      { order_id: "done", amount: 100, method: "upi" },
    ];
    const r = await verifyRiderUpiPayments({ order_ids: ["upi", "cash", "done"] });
    expect(r.verified).toBe(1);
    expect(r.amount).toBe(300);
    expect(state.updated.ids).toEqual(["upi"]);
    expect(r.skipped.map((s) => s.order_id).sort()).toEqual(["cash", "done"]);
  });

  it("records no payment row — the money was already recorded at the door", async () => {
    state.orders = [{ id: "a", total: 300, payment_status: "received" }];
    state.payments = [{ order_id: "a", amount: 300, method: "upi" }];
    await verifyRiderUpiPayments({ order_ids: ["a"] });
    // A second payment row here would double-count the order in every revenue
    // figure. This step is a mark, not a collection.
    expect(state.payments).toHaveLength(1);
  });
});
