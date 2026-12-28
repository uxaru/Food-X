/**
 * Every admin who holds the delivery/billing grant (super admin and sub-admin
 * alike) can assign, reassign and unassign delivery people. Runs the real API
 * routes, `updateOrderAdmin` and `runAutoAssign` against an in-memory table.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown> & { id: string };
const db: Record<string, Row[]> = {};

function table(name: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let patch: Record<string, unknown> | null = null;
  const run = () => {
    const rows = (db[name] ?? []).filter((r) => filters.every((f) => f(r)));
    if (patch) for (const r of rows) Object.assign(r, patch);
    return { data: rows.map((r) => ({ ...r })), error: null };
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q: any = {
    select: () => q,
    order: () => q,
    limit: () => q,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), q),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
    in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
    update: (p: Record<string, unknown>) => ((patch = p), q),
    maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
    single: async () => ({ data: run().data[0] ?? null, error: null }),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve(run()).then(res, rej),
  };
  return q;
}

vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: () => ({ from: table }) }));
vi.mock("@/lib/revalidate", () => ({ bustCaches: () => {} }));

type Sess = { role: "admin"; phone: string; isFullAdmin: boolean; grants: string[] };
let session: Sess | null = null;
vi.mock("@/lib/session", () => {
  const need = (grants: string[]) => {
    if (!session) throw new Error("Forbidden: admin required");
    if (!session.isFullAdmin && !grants.some((g) => session!.grants.includes(g)))
      throw new Error("Forbidden: grant required");
    return session;
  };
  return {
    requireGrant: async (g: string) => need([g]),
    requireAnyGrant: async (gs: string[]) => need(gs),
  };
});

import { PATCH } from "../../app/api/admin/orders/[id]/route";
import { POST as bulkUpdate } from "../../app/api/admin/orders/bulk-update/route";
import { POST as bulkAssign } from "../../app/api/admin/orders/bulk-assign/route";

const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SUPER: Sess = { role: "admin", phone: "9000000099", isFullAdmin: true, grants: [] };
const SUB: Sess = { role: "admin", phone: "9000000014", isFullAdmin: false, grants: ["delivery", "billing"] };
const NO_GRANT: Sess = { role: "admin", phone: "1111111111", isFullAdmin: false, grants: ["kitchen"] };

const patchReq = (id: string, body: unknown) =>
  PATCH(
    new Request("http://x/api", { method: "PATCH", body: JSON.stringify(body) }),
    { params: Promise.resolve({ id }) },
  );
const post = (fn: (req: Request) => Promise<Response>, body: unknown) =>
  fn(new Request("http://x/api", { method: "POST", body: JSON.stringify(body) }));
const order = (id: string) => db.orders.find((o) => o.id === id)!;

const RA = UUID(101); // rider A
const RB = UUID(102); // rider B
const ASSIGNED = UUID(1); // has rider A
const FREE = UUID(2); // no rider

beforeEach(() => {
  db.orders = [
    { id: ASSIGNED, rider_id: RA, rider_override: false, delivery_method: "home_inhouse", delivery_status: "queued", menu_id: UUID(9), customer_id: "c1", pincode: "600001" },
    { id: FREE, rider_id: null, rider_override: false, delivery_method: "home_inhouse", delivery_status: "queued", menu_id: UUID(9), customer_id: "c2", pincode: "600001" },
  ];
  db.rider_day = [{ id: "d1", menu_id: UUID(9), rider_id: RB }];
  db.customers = [];
  db.pincode_fees = [];
  db.riders = [{ id: RA, active: true }, { id: RB, active: true }];
  session = SUB;
});

const ADMINS: [string, Sess][] = [["super admin", SUPER], ["sub-admin (delivery+billing)", SUB]];

describe.each(ADMINS)("%s", (_name, who) => {
  beforeEach(() => {
    session = who;
  });

  it("reassigns an assigned order to another driver", async () => {
    expect((await patchReq(ASSIGNED, { rider_id: RB, rider_override: true })).status).toBe(200);
    expect(order(ASSIGNED).rider_id).toBe(RB);
  });

  it("unassigns a driver", async () => {
    expect((await patchReq(ASSIGNED, { rider_id: null, rider_override: true })).status).toBe(200);
    expect(order(ASSIGNED).rider_id).toBeNull();
  });

  it("moves an assigned order to pickup or partner", async () => {
    for (const m of ["home_partner", "pickup"]) {
      expect((await patchReq(ASSIGNED, { delivery_method: m, rider_id: null })).status).toBe(200);
    }
  });

  it("assigns an unassigned order", async () => {
    expect((await patchReq(FREE, { rider_id: RB, rider_override: true })).status).toBe(200);
    expect(order(FREE).rider_id).toBe(RB);
  });

  it("bulk update reassigns every selected order, none refused", async () => {
    const j = await (await post(bulkUpdate, { order_ids: [ASSIGNED, FREE], patch: { rider_id: RB } })).json();
    expect(j.failed).toBe(0);
    expect(order(ASSIGNED).rider_id).toBe(RB);
    expect(order(FREE).rider_id).toBe(RB);
  });

  it("auto-assign also re-balances already assigned orders", async () => {
    expect((await post(bulkAssign, { menu_id: UUID(9) })).status).toBe(200);
    expect(order(ASSIGNED).rider_id).toBe(RB);
    expect(order(FREE).rider_id).toBe(RB);
  });
});

it("an admin without the delivery or billing grant is still refused", async () => {
  session = NO_GRANT;
  expect((await patchReq(FREE, { rider_id: RB })).status).toBe(403);
  expect(order(FREE).rider_id).toBeNull();
});
