/**
 * Pins the rule that a delivery never moves money, and that a rider can never
 * settle a weekly/monthly tab customer.
 *
 * The bug these exist for: marking a monthly customer's stop delivered appeared
 * to mark their whole tab paid. Delivery itself was innocent, but every rider
 * settle path accepted `payment_status` 'weekly'/'monthly' in its update guard,
 * and the deliver endpoint still carried a legacy `mode` branch that recorded a
 * payment as a side effect of delivering. Both are closed here.
 *
 * Then it recurred, because asking the ORDER was not enough. A weekly customer
 * whose `customers.payment_term` still reads 'prepaid' — 35 of them in
 * production, a bulk-import artifact — has orders CREATED as 'pending', which
 * `isTabOrder` cannot see and `RIDER_SETTLEABLE` permits. Every field on that row
 * says pay-per-order, so the stop showed COLLECT UPI, the rider settled it at the
 * door, and it left the tab reading Paid with nobody having settled that tab.
 * The guard now asks the CUSTOMER, so a stale record cannot open the door.
 *
 * A regression would be invisible in the UI — the rider app hides the pay sheet
 * for tab stops, so only the server contract actually protects the tab.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import type { PaymentStatus } from "./types";

type Update = { patch: Record<string, unknown>; filters: [string, unknown[]][] };

const state: {
  order: Record<string, unknown> | null;
  /** What `customers.payment_term` says. 'prepaid' is the stale-record case. */
  storedTerm: string;
  /** Tab orders this customer has — what the record ought to have said. */
  tabOrders: { customer_id: string; payment_status: string; payment_term_snapshot: string }[];
  inserts: Record<string, unknown>[];
  updates: Update[];
} = { order: null, storedTerm: "prepaid", tabOrders: [], inserts: [], updates: [] };

/**
 * Chainable query stub: awaitable directly, or via .maybeSingle().
 *
 * `single` is the row a .maybeSingle() lookup returns; `list` is what awaiting
 * the builder returns. They differ because the two reads on `orders` are
 * different questions — one fetches this order, the other asks which of these
 * customers are on a tab.
 */
function chain(
  single: unknown,
  list: unknown,
  record?: (m: string, args: unknown[]) => void,
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q: any = {};
  for (const m of ["select", "eq", "in", "neq", "gte", "lte", "order", "limit", "or"]) {
    q[m] = (...args: unknown[]) => {
      record?.(m, args);
      return q;
    };
  }
  q.maybeSingle = () => Promise.resolve(single);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  q.then = (res: any, rej: any) => Promise.resolve(list).then(res, rej);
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
          select: () => chain({ data: [], error: null }, { data: [], error: null }),
        };
      }
      if (table === "customers") {
        return {
          select: () =>
            chain(
              { data: null, error: null },
              {
                data: [{ id: "cust-1", payment_term: state.storedTerm }],
                error: null,
              },
            ),
        };
      }
      return {
        select: () =>
          chain(
            { data: state.order, error: null },
            { data: state.tabOrders, error: null },
          ),
        update: (patch: Record<string, unknown>) => {
          const filters: [string, unknown[]][] = [];
          const q = chain({ error: null }, { error: null }, (m, args) =>
            filters.push([m, args]),
          );
          state.updates.push({ patch, filters });
          return q;
        },
      };
    },
  }),
}));

const { riderMarkDelivered, riderRecordCash, riderMarkUpiPaid } = await import("./rider");

const RIDER = "rider-1";
const ORDER = "order-1";

function givenOrder(payment_status: PaymentStatus) {
  state.order = {
    id: ORDER,
    customer_id: "cust-1",
    rider_id: RIDER,
    total: 200,
    payment_status,
  };
}

/** The reported case: the record says prepaid, the customer is really weekly. */
function givenCustomerIsReallyOnTab(term: "weekly" | "monthly") {
  state.storedTerm = "prepaid";
  state.tabOrders = [
    { customer_id: "cust-1", payment_status: term, payment_term_snapshot: term },
  ];
}

beforeEach(() => {
  state.order = null;
  state.storedTerm = "prepaid";
  state.tabOrders = [];
  state.inserts = [];
  state.updates = [];
});

describe("riderMarkDelivered", () => {
  it("writes delivery_status and nothing else", async () => {
    givenOrder("monthly");
    const r = await riderMarkDelivered(RIDER, ORDER);
    expect(r.ok).toBe(true);
    expect(state.updates).toHaveLength(1);
    // The whole point: a delivery touches exactly one column.
    expect(Object.keys(state.updates[0].patch)).toEqual(["delivery_status"]);
    expect(state.updates[0].patch.delivery_status).toBe("delivered");
    expect(state.inserts).toHaveLength(0);
  });
});

describe("rider settle paths reject tab orders", () => {
  for (const status of ["weekly", "monthly"] as const) {
    it(`riderRecordCash refuses a '${status}' order`, async () => {
      givenOrder(status);
      const r = await riderRecordCash({ riderId: RIDER, orderId: ORDER, amount: 200 });
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/tab/i);
      expect(state.inserts).toHaveLength(0);
      expect(state.updates).toHaveLength(0);
    });

    it(`riderMarkUpiPaid refuses a '${status}' order`, async () => {
      givenOrder(status);
      const r = await riderMarkUpiPaid({ riderId: RIDER, orderId: ORDER });
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/tab/i);
      expect(state.inserts).toHaveLength(0);
      expect(state.updates).toHaveLength(0);
    });
  }
});

describe("rider settle paths still work for per-order customers", () => {
  it("riderRecordCash records cash and bumps a COD order to received", async () => {
    givenOrder("cod");
    const r = await riderRecordCash({ riderId: RIDER, orderId: ORDER, amount: 200 });
    expect(r.ok).toBe(true);
    expect(state.inserts).toHaveLength(1);
    expect(state.inserts[0]).toMatchObject({ amount: 200, method: "cash", recorded_by: RIDER });
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0].patch).toEqual({ payment_status: "received" });
  });

  it("riderMarkUpiPaid records the UPI and stops at received, never paid", async () => {
    givenOrder("pending");
    const r = await riderMarkUpiPaid({ riderId: RIDER, orderId: ORDER });
    expect(r.ok).toBe(true);
    expect(state.inserts).toHaveLength(1);
    // Reconciled, because the money is real and never passes through the rider's
    // hands — it just is not VERIFIED, which is what 'paid' asserts.
    expect(state.inserts[0]).toMatchObject({ method: "upi", reconciled: true });
    // The rider is reporting a payment they cannot prove. Only a manager
    // checking the VPA statement moves it to 'paid'.
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0].patch).toEqual({ payment_status: "received" });
    expect(state.updates[0].patch).not.toEqual({ payment_status: "paid" });
  });

  it("neither door path can put an order straight into 'paid'", async () => {
    // The whole point of the change: 'paid' means someone verified the money.
    // No rider action may assert that, whatever the order or the method.
    for (const status of ["pending", "cod"] as const) {
      state.updates = [];
      state.inserts = [];
      givenOrder(status);
      await riderMarkUpiPaid({ riderId: RIDER, orderId: ORDER });
      givenOrder(status);
      await riderRecordCash({ riderId: RIDER, orderId: ORDER, amount: 200 });
      for (const u of state.updates) {
        expect(u.patch.payment_status).not.toBe("paid");
      }
    }
  });

  it("the status guard on the bump never lists weekly or monthly", async () => {
    // Belt and braces: even if the early return were removed, the UPDATE itself
    // must not be able to match a tab order.
    givenOrder("cod");
    await riderRecordCash({ riderId: RIDER, orderId: ORDER, amount: 200 });
    const inFilter = state.updates[0].filters.find(([m]) => m === "in");
    expect(inFilter).toBeDefined();
    const allowed = inFilter![1][1] as string[];
    expect(allowed).not.toContain("weekly");
    expect(allowed).not.toContain("monthly");
  });
});

/**
 * The recurrence. Every order row below says pay-per-order; only the customer
 * knows better. Before the customer-level guard these all settled.
 */
describe("rider settle paths reject a tab CUSTOMER whose order rows say otherwise", () => {
  for (const term of ["weekly", "monthly"] as const) {
    it(`riderMarkUpiPaid refuses a 'pending' order for a ${term} customer`, async () => {
      givenOrder("pending");
      givenCustomerIsReallyOnTab(term);
      const r = await riderMarkUpiPaid({ riderId: RIDER, orderId: ORDER });
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/tab/i);
      // No money invented, no status moved — the bill stays whole.
      expect(state.inserts).toHaveLength(0);
      expect(state.updates).toHaveLength(0);
    });

    it(`riderRecordCash refuses a 'cod' order for a ${term} customer`, async () => {
      givenOrder("cod");
      givenCustomerIsReallyOnTab(term);
      const r = await riderRecordCash({ riderId: RIDER, orderId: ORDER, amount: 200 });
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/tab/i);
      expect(state.inserts).toHaveLength(0);
      expect(state.updates).toHaveLength(0);
    });
  }

  it("refuses on the stored arrangement alone, with no tab orders yet", async () => {
    // A customer correctly set to weekly who has not yet had a tab order — their
    // very first stop must not be collected at the door either.
    givenOrder("pending");
    state.storedTerm = "weekly";
    state.tabOrders = [];
    const r = await riderMarkUpiPaid({ riderId: RIDER, orderId: ORDER });
    expect(r.ok).toBe(false);
    expect(state.inserts).toHaveLength(0);
  });

  it("still lets the rider mark a tab customer's stop DELIVERED", async () => {
    // The rule is "deliver, never collect" — not "do nothing". Sliding to
    // deliver is the rider's whole job at a tab stop.
    givenOrder("pending");
    givenCustomerIsReallyOnTab("weekly");
    const r = await riderMarkDelivered(RIDER, ORDER);
    expect(r.ok).toBe(true);
    expect(Object.keys(state.updates[0].patch)).toEqual(["delivery_status"]);
    expect(state.inserts).toHaveLength(0);
  });
});
