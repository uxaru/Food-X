/**
 * Pins `getCustomerTab` — the single source of truth behind /bills,
 * /outstanding, /profile and the order page.
 *
 * Three failure modes this locks down, all of which showed the customer ₹0
 * when they in fact owed money:
 *
 *   1. "Paid" was read off `payment_status`, so a status flip with no money
 *      behind it silently zeroed the tab.
 *   2. Orders were selected by live `payment_status IN ('weekly','monthly')`,
 *      so a flipped order vanished from the list entirely instead of showing
 *      as settled.
 *   3. The query error was discarded, so any DB failure rendered as
 *      "you're all settled 🎉".
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

type Row = Record<string, unknown>;

const state: {
  orders: Row[] | null;
  ordersError: unknown;
  payments: { order_id: string; amount: number }[] | null;
  paymentsError: unknown;
} = { orders: [], ordersError: null, payments: [], paymentsError: null };

function chain(result: unknown) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q: any = {};
  for (const m of ["select", "eq", "in", "neq", "or", "order", "limit"]) {
    q[m] = () => q;
  }
  q.maybeSingle = () => Promise.resolve(result);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  q.then = (res: any, rej: any) => Promise.resolve(result).then(res, rej);
  return q;
}

vi.mock("../supabase/server", () => ({
  supabaseAdmin: () => ({
    from: (table: string) =>
      table === "payments"
        ? chain({ data: state.payments, error: state.paymentsError })
        : chain({ data: state.orders, error: state.ordersError }),
  }),
}));

const { getCustomerTab } = await import("./orders");

function order(over: Row = {}): Row {
  return {
    id: "o1",
    order_no: "FX26001",
    meal_date: "2026-08-01",
    meal_type: "lunch",
    total: 100,
    delivery_fee: 0,
    subtotal: 100,
    payment_status: "monthly",
    payment_term_snapshot: "monthly",
    delivery_status: "delivered",
    items: [],
    ...over,
  };
}

beforeEach(() => {
  state.orders = [];
  state.ordersError = null;
  state.payments = [];
  state.paymentsError = null;
});

describe("getCustomerTab", () => {
  it("sums what is owed across the tab", async () => {
    state.orders = [order({ id: "a" }), order({ id: "b", total: 250 })];
    const tab = await getCustomerTab("c1");
    expect(tab.totalBilled).toBe(350);
    expect(tab.alreadyPaid).toBe(0);
    expect(tab.remaining).toBe(350);
    expect(tab.outstanding).toHaveLength(2);
    expect(tab.term).toBe("monthly");
    expect(tab.loadError).toBe(false);
  });

  it("subtracts partial payments instead of treating an order all-or-nothing", async () => {
    state.orders = [order({ id: "a", total: 100 })];
    state.payments = [{ order_id: "a", amount: 40 }];
    const tab = await getCustomerTab("c1");
    expect(tab.alreadyPaid).toBe(40);
    expect(tab.remaining).toBe(60);
    expect(tab.orders[0].due).toBe(60);
    expect(tab.outstanding).toHaveLength(1);
  });

  it("does NOT zero the tab when payment_status says paid but no money was recorded", async () => {
    // This is the corruption the bug produced. The balance must stay visible.
    state.orders = [order({ id: "a", payment_status: "paid" })];
    state.payments = [];
    const tab = await getCustomerTab("c1");
    expect(tab.remaining).toBe(100);
    expect(tab.outstanding).toHaveLength(1);
  });

  it("keeps a settled order listed rather than dropping it off the tab", async () => {
    state.orders = [
      order({ id: "a", payment_status: "received" }),
      order({ id: "b", total: 60 }),
    ];
    state.payments = [{ order_id: "a", amount: 100 }];
    const tab = await getCustomerTab("c1");
    expect(tab.orders).toHaveLength(2); // both still shown…
    expect(tab.outstanding.map((o) => o.id)).toEqual(["b"]); // …only one owing
    expect(tab.remaining).toBe(60);
  });

  it("stays on the tab via payment_term_snapshot after the status moves", async () => {
    state.orders = [order({ id: "a", payment_status: "received", payment_term_snapshot: "monthly" })];
    state.payments = [{ order_id: "a", amount: 100 }];
    const tab = await getCustomerTab("c1");
    expect(tab.term).toBe("monthly");
    expect(tab.orders).toHaveLength(1);
  });

  it("never overpays out the balance", async () => {
    state.orders = [order({ id: "a", total: 100 })];
    state.payments = [{ order_id: "a", amount: 250 }];
    const tab = await getCustomerTab("c1");
    expect(tab.orders[0].due).toBe(0);
    expect(tab.remaining).toBe(0);
  });

  it("reports a failed read instead of an empty, settled-looking tab", async () => {
    state.orders = null;
    state.ordersError = { message: "boom" };
    const tab = await getCustomerTab("c1");
    expect(tab.loadError).toBe(true);
    expect(tab.remaining).toBe(0);
    expect(tab.orders).toHaveLength(0);
  });

  it("reports a failed payments read too", async () => {
    state.orders = [order()];
    state.payments = null;
    state.paymentsError = { message: "boom" };
    const tab = await getCustomerTab("c1");
    expect(tab.loadError).toBe(true);
  });

  it("returns a clean empty tab for a customer with no tab orders", async () => {
    state.orders = [];
    const tab = await getCustomerTab("c1");
    expect(tab.loadError).toBe(false);
    expect(tab.term).toBeNull();
    expect(tab.remaining).toBe(0);
  });
});
