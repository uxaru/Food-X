/**
 * Pins the one rule `acknowledgeOrderPayment` must never break again: it writes
 * money, and only money.
 *
 * Every admin route that marks an order paid funnels into this function — the
 * Orders page payment dropdown, the order editor, the bulk update, the Payments
 * page acknowledge buttons, settle-stops. It used to close the stop as well,
 * writing `delivery_status='delivered'` whenever the order had a rider and a
 * meal_date that had already passed. That covered rounds where the rider forgot
 * to slide, at the cost of inventing deliveries nobody performed: an order paid
 * at the counter read as though it had reached a door.
 *
 * Delivery is a physical fact, and only the person who carried the food can
 * assert it — the rider's slide (`riderMarkDelivered`), or a manager
 * deliberately picking "Delivered" on the Orders page. A paid stop that was
 * never slid stays `queued` and stays visible on the Delivery board, which is
 * how it gets chased.
 *
 * So: no test here asserts a delivery is written. They assert the patch this
 * function sends to `orders` carries no `delivery_status` key at all, on both
 * of the branches that write it.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

type Order = {
  id: string;
  customer_id: string;
  total: number;
  payment_status: string;
  /** Present on the row so the stub mirrors the real table — the function is
   *  expected never to read it, let alone write it. */
  delivery_status: string;
  rider_id: string | null;
  meal_date: string;
};
type Payment = { order_id: string; amount: number; method?: string };

const state: {
  orders: Order[];
  payments: Payment[];
  /** Every patch sent to the `orders` table, in order. */
  orderPatches: Record<string, unknown>[];
  /** Every row inserted into `payments`. */
  inserted: Record<string, unknown>[];
} = { orders: [], payments: [], orderPatches: [], inserted: [] };

function table(name: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q: any = {};
  let patch: Record<string, unknown> | null = null;
  let insertRow: Record<string, unknown> | null = null;
  const eqs: Record<string, unknown> = {};
  q.select = () => q;
  q.update = (p: Record<string, unknown>) => {
    patch = p;
    return q;
  };
  q.insert = (r: Record<string, unknown>) => {
    insertRow = r;
    return q;
  };
  q.eq = (col: string, v: unknown) => {
    eqs[col] = v;
    return q;
  };
  q.maybeSingle = () =>
    Promise.resolve({
      data: state.orders.find((o) => o.id === eqs.id) ?? null,
      error: null,
    });
  // Reads, the insert and both updates are plain awaits on the builder.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  q.then = (res: any, rej: any) => {
    if (insertRow) {
      state.inserted.push(insertRow);
      return Promise.resolve({ error: null }).then(res, rej);
    }
    if (patch) {
      if (name === "orders") state.orderPatches.push(patch);
      return Promise.resolve({ error: null }).then(res, rej);
    }
    const data = state.payments.filter((p) => p.order_id === eqs.order_id);
    return Promise.resolve({ data, error: null }).then(res, rej);
  };
  return q;
}

vi.mock("../supabase/server", () => ({
  supabaseAdmin: () => ({ from: (t: string) => table(t) }),
}));

const { acknowledgeOrderPayment } = await import("./ops");

/** A stop in the exact shape the deleted guard used to fire on. */
function stop(over: Partial<Order> = {}): Order {
  return {
    id: "a",
    customer_id: "c1",
    total: 300,
    payment_status: "pending",
    delivery_status: "queued",
    rider_id: "r1",
    meal_date: "2020-01-01", // safely in the past
    ...over,
  };
}

beforeEach(() => {
  state.orders = [];
  state.payments = [];
  state.orderPatches = [];
  state.inserted = [];
});

describe("acknowledgeOrderPayment — delivery is never inferred from payment", () => {
  it("records the payment and leaves an un-slid stop queued", async () => {
    state.orders = [stop()];
    const r = await acknowledgeOrderPayment({
      order_id: "a",
      method: "cash",
      recorded_by: "admin",
    });
    expect(r).toEqual({ settled: true, amount: 300 });
    // The money landed...
    expect(state.inserted).toHaveLength(1);
    expect(state.inserted[0]).toMatchObject({ order_id: "a", amount: 300, method: "cash" });
    // ...and the order patch says nothing about delivery.
    expect(state.orderPatches).toEqual([{ payment_status: "paid" }]);
    expect(state.orderPatches[0]).not.toHaveProperty("delivery_status");
  });

  it("leaves delivery alone on the already-covered branch too", async () => {
    // owe <= 0: partial payments already cover the total, so the function takes
    // the other of its two write paths.
    state.orders = [stop()];
    state.payments = [{ order_id: "a", amount: 300, method: "cash" }];
    const r = await acknowledgeOrderPayment({
      order_id: "a",
      method: "cash",
      recorded_by: "admin",
    });
    expect(r).toEqual({ settled: true, amount: 0 });
    expect(state.inserted).toEqual([]); // nothing new to charge
    expect(state.orderPatches).toEqual([{ payment_status: "paid" }]);
    expect(state.orderPatches[0]).not.toHaveProperty("delivery_status");
  });

  it("stamps the VPA on a UPI receipt and nothing else", async () => {
    // A stop mid-round ('out') with a rider: the old guard closed this one too.
    state.orders = [stop({ delivery_status: "out" })];
    await acknowledgeOrderPayment({
      order_id: "a",
      method: "upi",
      vpa: "kitchen@upi",
      upi_utr: "UTR123",
      recorded_by: "admin",
    });
    // Exact shape — vpa is the only field allowed to ride along.
    expect(state.orderPatches).toEqual([
      { payment_status: "paid", vpa: "kitchen@upi" },
    ]);
    expect(state.inserted[0]).toMatchObject({ method: "upi", upi_utr: "UTR123" });
  });

  it("still refuses an order that is already settled", async () => {
    for (const status of ["paid", "received", "handover"]) {
      state.orders = [stop({ payment_status: status })];
      state.orderPatches = [];
      state.inserted = [];
      const r = await acknowledgeOrderPayment({
        order_id: "a",
        method: "cash",
        recorded_by: "admin",
      });
      expect(r).toEqual({ settled: false, amount: 0 });
      expect(state.orderPatches).toEqual([]);
      expect(state.inserted).toEqual([]);
    }
  });
});
