/**
 * Pickup and partner orders are created with no rider. A rider allowed them
 * (riders.can_pickup / can_partner, migration 0044) sees the day's unclaimed
 * ones, and the first thing they do with one — deliver it, take money — makes
 * it theirs. A rider without the permission must never see or touch them, and
 * an order one rider has claimed is closed to everyone else.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const db: { orders: Row[]; riders: Row[]; payments: Row[] } = { orders: [], riders: [], payments: [] };

function table(name: "orders" | "riders" | "payments" | "customers") {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q: any = {};
  const filters: ((r: Row) => boolean)[] = [];
  let patch: Row | null = null;
  q.select = () => q;
  // Not filters this test cares about (date windows on the tab-term lookup).
  for (const m of ["order", "gte", "lte", "or", "limit"]) q[m] = () => q;
  q.eq = (c: string, v: unknown) => (filters.push((r) => r[c] === v), q);
  q.neq = (c: string, v: unknown) => (filters.push((r) => r[c] !== v), q);
  q.is = (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q);
  q.in = (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q);
  q.update = (p: Row) => ((patch = p), q);
  q.insert = (row: Row) => {
    db.payments.push(row);
    return Promise.resolve({ error: null });
  };
  const rows = () => (name === "customers" ? [] : db[name]).filter((r) => filters.every((f) => f(r)));
  q.maybeSingle = () => Promise.resolve({ data: rows()[0] ?? null, error: null });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  q.then = (res: any, rej: any) => {
    if (patch) {
      for (const r of rows()) Object.assign(r, patch);
      return Promise.resolve({ error: null }).then(res, rej);
    }
    return Promise.resolve({ data: rows(), error: null }).then(res, rej);
  };
  return q;
}

vi.mock("../supabase/server", () => ({
  supabaseAdmin: () => ({ from: (t: "orders" | "riders" | "payments" | "customers") => table(t) }),
}));

const { listRiderStops, riderMarkDelivered, riderRecordCash } = await import("./rider");

const DAY = "2026-11-02";

function order(id: string, over: Row = {}): Row {
  return {
    id,
    customer_id: `c-${id}`,
    customer: { id: `c-${id}`, name: id, phone: "9000000000" },
    items: [],
    meal_date: DAY,
    rider_id: null,
    delivery_method: "home_inhouse",
    delivery_status: "queued",
    payment_status: "cod",
    total: 200,
    ...over,
  };
}

beforeEach(() => {
  db.payments = [];
  db.riders = [
    { id: "prabu", can_pickup: true, can_partner: true },
    { id: "venkatesh", can_pickup: true, can_partner: false },
    { id: "other", can_pickup: false, can_partner: false },
  ];
  db.orders = [
    order("own", { rider_id: "other", delivery_method: "home_inhouse" }),
    order("pickup", { delivery_method: "pickup" }),
    order("partner", { delivery_method: "home_partner" }),
    order("cancelled-pickup", { delivery_method: "pickup", delivery_status: "canceled" }),
    order("unassigned-home", { delivery_method: "home_inhouse" }),
  ];
});

const ids = async (rider: string) => (await listRiderStops(rider, DAY)).map((s) => s.id).sort();

describe("listRiderStops", () => {
  it("adds the day's unclaimed pickup and partner orders for a rider allowed them", async () => {
    expect(await ids("prabu")).toEqual(["partner", "pickup"]);
  });

  it("adds only the kinds the rider is allowed", async () => {
    expect(await ids("venkatesh")).toEqual(["pickup"]);
  });

  it("shows nothing extra to a rider without the permission", async () => {
    expect(await ids("other")).toEqual(["own"]);
  });
});

describe("claiming a hand-off order", () => {
  it("makes a pickup the rider's when they mark it delivered, keeping it a pickup", async () => {
    expect(await riderMarkDelivered("venkatesh", "pickup")).toEqual({ ok: true });
    const o = db.orders.find((r) => r.id === "pickup")!;
    expect(o).toMatchObject({ rider_id: "venkatesh", delivery_method: "pickup", delivery_status: "delivered" });
  });

  it("records cash against the claiming rider, and closes the order to others", async () => {
    expect(await riderRecordCash({ riderId: "prabu", orderId: "partner", amount: 200 })).toEqual({ ok: true });
    expect(db.orders.find((r) => r.id === "partner")).toMatchObject({ rider_id: "prabu" });
    expect(db.payments).toEqual([expect.objectContaining({ order_id: "partner", recorded_by: "prabu" })]);

    // Gone from the next rider's list, and refused if they try anyway.
    expect(await ids("venkatesh")).toEqual(["pickup"]);
    const r = await riderRecordCash({ riderId: "venkatesh", orderId: "partner", amount: 200 });
    expect(r.ok).toBe(false);
  });

  it("refuses a rider without the permission and leaves the order unclaimed", async () => {
    const r = await riderRecordCash({ riderId: "other", orderId: "pickup", amount: 200 });
    expect(r.ok).toBe(false);
    expect(db.orders.find((o) => o.id === "pickup")!.rider_id).toBeNull();
    expect(db.payments).toEqual([]);
  });

  it("never lets the permission reach an ordinary unassigned delivery", async () => {
    await riderMarkDelivered("prabu", "unassigned-home");
    expect(db.orders.find((o) => o.id === "unassigned-home")).toMatchObject({
      rider_id: null,
      delivery_status: "queued",
    });
  });
});
