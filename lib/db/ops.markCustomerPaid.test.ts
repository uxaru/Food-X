/**
 * Pins the scope of `markCustomerOrdersPaid`.
 *
 * The first bug: this settled EVERY non-cancelled order for the customer, with
 * no date or id bound. The admin's "Mark all paid" showed a count taken from the
 * Payments page's 30-day window, so one tap also cleared months of older
 * weekly/monthly bills — the customer's whole tab dropped to ₹0 on the admin
 * page and on /bills, /outstanding and /profile.
 *
 * The second bug, and why an id bound alone was not enough: the sheet's ids run
 * to TODAY, so closing last week on a Monday handed over that Monday's order
 * too — unpaid, in the window, and belonging to the week still running. It was
 * marked paid while sitting at delivery_status='queued'.
 *
 * The contract now: settle exactly the ids passed; only if they belong to this
 * customer; only if delivered; and only if on or before `through_date`. Anything
 * refused comes back in `skipped` with a reason rather than vanishing.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

type Row = {
  id: string;
  order_no: string | null;
  total: number;
  meal_date: string;
  payment_status: string;
};

const state: {
  /** Every order in the table, keyed as the DB would hold it. */
  all: (Row & { customer_id: string; delivery_status: string })[];
  /** Filters the last orders-select actually applied. */
  selectedIds: string[] | null;
  selectedCustomer: string | null;
  inserts: Record<string, unknown>[];
  statusUpdates: { id: string; patch: Record<string, unknown> }[];
} = {
  all: [],
  selectedIds: null,
  selectedCustomer: null,
  inserts: [],
  statusUpdates: [],
};

function ordersQuery() {
  let ids: string[] | null = null;
  let customer: string | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q: any = {
    select: () => q,
    neq: () => q,
    eq: (col: string, val: string) => {
      if (col === "customer_id") customer = val;
      return q;
    },
    in: (_col: string, batch: string[]) => {
      ids = batch;
      state.selectedIds = batch;
      state.selectedCustomer = customer;
      const rows = state.all.filter(
        (o) =>
          batch.includes(o.id) &&
          o.customer_id === customer &&
          o.delivery_status !== "canceled",
      );
      return Promise.resolve({ data: rows, error: null });
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    then: (res: any) => {
      void ids;
      return Promise.resolve({ data: [], error: null }).then(res);
    },
  };
  return q;
}

vi.mock("../supabase/server", () => ({
  supabaseAdmin: () => ({
    from(table: string) {
      if (table === "payments") {
        return {
          insert: (row: Record<string, unknown>) => {
            state.inserts.push(row);
            return Promise.resolve({ error: null });
          },
          select: () => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const q: any = {
              in: () => Promise.resolve({ data: [], error: null }),
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              then: (res: any) => Promise.resolve({ data: [], error: null }).then(res),
            };
            return q;
          },
        };
      }
      return {
        select: () => ordersQuery(),
        update: (patch: Record<string, unknown>) => ({
          eq: (_col: string, id: string) => {
            state.statusUpdates.push({ id, patch });
            return Promise.resolve({ error: null });
          },
        }),
      };
    },
  }),
}));

const { markCustomerOrdersPaid } = await import("./ops");

/**
 * The cycle being closed ends Sunday 2026-08-16. Monday the 17th is the first
 * day of the week still running — the exact shape of the reported bug.
 */
const THROUGH = "2026-08-16";

beforeEach(() => {
  state.all = [
    // In the admin's 30-day window, delivered, inside the closed cycle
    { id: "recent", order_no: "DL1", customer_id: "c1", total: 100, meal_date: "2026-08-14", payment_status: "monthly", delivery_status: "delivered" },
    // Months older — must NOT be touched unless explicitly listed
    { id: "old-1", order_no: "DL2", customer_id: "c1", total: 200, meal_date: "2026-06-10", payment_status: "monthly", delivery_status: "delivered" },
    { id: "old-2", order_no: "DL3", customer_id: "c1", total: 300, meal_date: "2026-06-11", payment_status: "monthly", delivery_status: "delivered" },
    // Someone else's order
    { id: "other", order_no: "DL4", customer_id: "c2", total: 400, meal_date: "2026-08-14", payment_status: "monthly", delivery_status: "delivered" },
    // THIS is the order that keeps getting swept: the new cycle's first day,
    // placed and queued, not delivered, dated after the cutoff.
    { id: "next-cycle", order_no: "DL5", customer_id: "c1", total: 190, meal_date: "2026-08-17", payment_status: "weekly", delivery_status: "queued" },
    // Inside the closed cycle but never delivered — no meal, no bill.
    { id: "undelivered", order_no: "DL6", customer_id: "c1", total: 150, meal_date: "2026-08-15", payment_status: "weekly", delivery_status: "queued" },
    // On the cutoff day itself, delivered: this one DOES settle.
    { id: "on-cutoff", order_no: "DL7", customer_id: "c1", total: 175, meal_date: THROUGH, payment_status: "weekly", delivery_status: "delivered" },
  ];
  state.selectedIds = null;
  state.selectedCustomer = null;
  state.inserts = [];
  state.statusUpdates = [];
});

describe("markCustomerOrdersPaid — id scope", () => {
  it("settles only the ids it was given, leaving the rest of the tab alone", async () => {
    const r = await markCustomerOrdersPaid({
      customer_id: "c1",
      order_ids: ["recent"],
      through_date: THROUGH,
      method: "cash",
      recorded_by: "admin",
    });
    expect(r.settled).toBe(1);
    expect(r.amount).toBe(100);
    expect(state.statusUpdates.map((u) => u.id)).toEqual(["recent"]);
    expect(state.inserts).toHaveLength(1);
    expect(state.inserts[0]).toMatchObject({ order_id: "recent", amount: 100 });
  });

  it("ignores ids belonging to another customer", async () => {
    const r = await markCustomerOrdersPaid({
      customer_id: "c1",
      order_ids: ["recent", "other"],
      through_date: THROUGH,
      method: "cash",
      recorded_by: "admin",
    });
    expect(r.settled).toBe(1);
    expect(state.statusUpdates.map((u) => u.id)).toEqual(["recent"]);
  });

  it("is a no-op on an empty id list rather than settling everything", async () => {
    const r = await markCustomerOrdersPaid({
      customer_id: "c1",
      order_ids: [],
      through_date: THROUGH,
      method: "cash",
      recorded_by: "admin",
    });
    expect(r).toEqual({ settled: 0, amount: 0, skipped: [] });
    expect(state.selectedIds).toBeNull(); // never even queried
    expect(state.inserts).toHaveLength(0);
    expect(state.statusUpdates).toHaveLength(0);
  });

  it("skips orders that are already settled", async () => {
    state.all[1].payment_status = "paid";
    const r = await markCustomerOrdersPaid({
      customer_id: "c1",
      order_ids: ["recent", "old-1"],
      through_date: THROUGH,
      method: "cash",
      recorded_by: "admin",
    });
    expect(r.settled).toBe(1);
    expect(state.statusUpdates.map((u) => u.id)).toEqual(["recent"]);
    expect(r.skipped).toEqual([
      { order_id: "old-1", order_no: "DL2", reason: "already_settled", amount: 200 },
    ]);
  });
});

describe("markCustomerOrdersPaid — cycle bound", () => {
  it("refuses the next cycle's order even when the client sends its id", async () => {
    // The reported bug, exactly: closing the week that ended THROUGH, with
    // Monday's order in the set the sheet handed over.
    const r = await markCustomerOrdersPaid({
      customer_id: "c1",
      order_ids: ["recent", "next-cycle"],
      through_date: THROUGH,
      method: "cash",
      recorded_by: "admin",
    });
    expect(r.settled).toBe(1);
    expect(state.statusUpdates.map((u) => u.id)).toEqual(["recent"]);
    // No money invented against it either — the tab keeps showing it owing.
    expect(state.inserts.map((i) => i.order_id)).toEqual(["recent"]);
    expect(r.skipped).toEqual([
      { order_id: "next-cycle", order_no: "DL5", reason: "after_cycle", amount: 190 },
    ]);
  });

  it("settles an order dated on the cutoff day itself", async () => {
    const r = await markCustomerOrdersPaid({
      customer_id: "c1",
      order_ids: ["on-cutoff"],
      through_date: THROUGH,
      method: "cash",
      recorded_by: "admin",
    });
    expect(r.settled).toBe(1);
    expect(r.amount).toBe(175);
    expect(r.skipped).toEqual([]);
  });
});

describe("markCustomerOrdersPaid — delivered bound", () => {
  it("refuses an order that has not been delivered", async () => {
    const r = await markCustomerOrdersPaid({
      customer_id: "c1",
      order_ids: ["recent", "undelivered"],
      through_date: THROUGH,
      method: "cash",
      recorded_by: "admin",
    });
    expect(r.settled).toBe(1);
    expect(state.statusUpdates.map((u) => u.id)).toEqual(["recent"]);
    expect(r.skipped).toEqual([
      { order_id: "undelivered", order_no: "DL6", reason: "not_delivered", amount: 150 },
    ]);
  });

  it("refuses an order that is out with the rider but not yet delivered", async () => {
    state.all.find((o) => o.id === "undelivered")!.delivery_status = "out";
    const r = await markCustomerOrdersPaid({
      customer_id: "c1",
      order_ids: ["undelivered"],
      through_date: THROUGH,
      method: "cash",
      recorded_by: "admin",
    });
    expect(r.settled).toBe(0);
    expect(state.inserts).toHaveLength(0);
    expect(r.skipped[0]).toMatchObject({ reason: "not_delivered" });
  });

  it("reports both refusals when a whole tab is closed at once", async () => {
    const r = await markCustomerOrdersPaid({
      customer_id: "c1",
      order_ids: ["recent", "old-1", "on-cutoff", "undelivered", "next-cycle"],
      through_date: THROUGH,
      method: "cash",
      recorded_by: "admin",
    });
    expect(r.settled).toBe(3);
    expect(r.amount).toBe(475); // 100 + 200 + 175
    expect(new Set(state.statusUpdates.map((u) => u.id))).toEqual(
      new Set(["recent", "old-1", "on-cutoff"]),
    );
    expect(
      r.skipped.map((s) => [s.order_id, s.reason]).sort(),
    ).toEqual([
      ["next-cycle", "after_cycle"],
      ["undelivered", "not_delivered"],
    ]);
  });
});
