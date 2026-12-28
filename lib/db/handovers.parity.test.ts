/**
 * Pins the `settlement_overview()` SQL (migration 0032) to the JavaScript it
 * replaced.
 *
 * This guards the number that decides whether a rider gets chased for cash, so
 * the fixture targets the rules that are easy to lose in translation (see the
 * FIDELITY block in the migration):
 *
 *   1. shortfall is per (rider, day) — over-remitting on one day must NOT cancel
 *      what is owed on another
 *   2. a key only counts as owing when the shortfall exceeds 0.01
 *   3. handed_over sums ALL handover rows; pending considers only keys with cash
 *   4. only delivered orders WITH a rider count
 *
 * Production has no `cash_handovers` rows at all (0027 was never applied), so a
 * captured fixture could not exercise any of this. These rows are synthetic and
 * chosen so each rule fails loudly if broken.
 */
import { describe, expect, it } from "vitest";
import { aggregateSettlement } from "./handovers";

type Stop = { id: string; meal_date: string; rider_id: string | null };
type Pay = { order_id: string | null; amount: number; method: "cash" | "upi" };
type Hand = { rider_id: string; meal_date: string; amount: number };

const stops: Stop[] = [
  { id: "o1", meal_date: "2026-08-01", rider_id: "r1" }, // rule 1: r1 over-remits Mon
  { id: "o2", meal_date: "2026-08-02", rider_id: "r1" }, // rule 1: r1 still owes Tue
  { id: "o3", meal_date: "2026-08-01", rider_id: "r2" }, // partial: 0.50 short
  { id: "o4", meal_date: "2026-08-01", rider_id: "r3" }, // upi only -> never owing
  { id: "o5", meal_date: "2026-08-03", rider_id: "r2" }, // exactly settled
];

const payments: Pay[] = [
  { order_id: "o1", amount: 500, method: "cash" },
  { order_id: "o2", amount: 300, method: "cash" },
  { order_id: "o3", amount: 100.5, method: "cash" },
  { order_id: "o4", amount: 250, method: "upi" },
  { order_id: "o5", amount: 400, method: "cash" },
  { order_id: null, amount: 42, method: "cash" }, // orphaned payment
  { order_id: "o99", amount: 999, method: "cash" }, // rule 4: not a delivered stop
];

const handovers: Hand[] = [
  { rider_id: "r1", meal_date: "2026-08-01", amount: 700 }, // over-remitted by 200
  { rider_id: "r2", meal_date: "2026-08-01", amount: 100 }, // leaves 0.50 owing
  { rider_id: "r2", meal_date: "2026-08-03", amount: 400 }, // exact
  { rider_id: "r9", meal_date: "2026-08-01", amount: 50 }, // rule 3: no cash for this key
];

describe("aggregateSettlement — the rules settlement_overview() must reproduce", () => {
  const r = aggregateSettlement(stops, payments, handovers);

  it("only counts payments on delivered rider stops", () => {
    // 500 + 300 + 100.50 + 400 = 1300.50. Orphan and o99 excluded.
    expect(r.overall.cash_collected).toBeCloseTo(1300.5, 2);
    expect(r.overall.upi_collected).toBeCloseTo(250, 2);
  });

  it("sums shortfall per (rider, day), so a surplus cannot offset another day", () => {
    // r1: Mon 500 vs 700 handed = -200 (not owing). Tue 300 vs 0 = 300 owing.
    // r2: Mon 100.50 vs 100 = 0.50 owing.
    // A grand-total subtraction would give 100.50, hiding 200 of real debt.
    expect(r.overall.pending).toBeCloseTo(300.5, 2);
    expect(r.duesByDate["2026-08-02"]).toBeCloseTo(300, 2);
    expect(r.duesByDate["2026-08-01"]).toBeCloseTo(0.5, 2);
    expect(r.duesByDate["2026-08-03"]).toBeUndefined(); // exactly settled
  });

  it("counts every handover row in handed_over, including keys with no cash", () => {
    // 700 + 100 + 400 + 50 = 1250; r9's 50 has no matching cash but still counts.
    expect(r.overall.handed_over).toBeCloseTo(1250, 2);
  });

  it("keys cashByDate on every day with cash, settled or not", () => {
    // The whole point of the day strip's green figure: 03 Aug is absent from
    // duesByDate because it reconciled exactly, but it still moved 400 of cash
    // and must not render as an empty day.
    expect(r.cashByDate["2026-08-01"]).toBeCloseTo(600.5, 2); // r1 500 + r2 100.50
    expect(r.cashByDate["2026-08-02"]).toBeCloseTo(300, 2);
    expect(r.cashByDate["2026-08-03"]).toBeCloseTo(400, 2);
    // UPI never lands here — o4 was r3's only order and it was paid online.
    expect(Object.keys(r.cashByDate).sort()).toEqual([
      "2026-08-01",
      "2026-08-02",
      "2026-08-03",
    ]);
  });

  it("reports riders owing, deliveries and distinct days", () => {
    expect(r.overall.riders_owing).toBe(2); // r1 (Tue) and r2 (Mon)
    expect(r.overall.deliveries).toBe(5);
    expect(r.overall.days).toBe(3);
  });
});

/**
 * The one place SQL and JS deliberately DISAGREE, documented rather than papered
 * over.
 *
 * Amounts are numeric(8,2), so the smallest possible non-zero shortfall is
 * exactly 0.01 — and `short > 0.01` is meant to ignore it. In float64 that
 * comparison is not decidable: the same 1-paisa shortfall reads as owing or not
 * depending on the magnitude of the operands. Postgres numeric is exact and
 * answers "not owing" every time.
 *
 * So the SQL is deterministic where the JS was not, and the divergence is capped
 * at 0.01 per (rider, day) — only ever on exact-1-paisa shortfalls. Moving to
 * SQL fixes this; it does not introduce it.
 */
describe("the 0.01 boundary: JS float is non-deterministic, SQL numeric is not", () => {
  it("shows float64 giving different answers to the same 1-paisa shortfall", () => {
    expect(100.01 - 100 > 0.01).toBe(true); // counted as owing
    expect(200.01 - 200 > 0.01).toBe(false); // identical debt, NOT counted
    expect(50.01 - 50 > 0.01).toBe(false);
  });

  it("records the JS behaviour the SQL intentionally replaces", () => {
    const r = aggregateSettlement(
      [{ id: "x", meal_date: "2026-08-01", rider_id: "r1" }],
      [{ order_id: "x", amount: 100.01, method: "cash" }],
      [{ rider_id: "r1", meal_date: "2026-08-01", amount: 100 }],
    );
    // Float dust pushes this over the threshold; settlement_overview() returns 0
    // pending for the same input, which is the intended reading of "> 1 paisa".
    expect(r.overall.pending).toBeCloseTo(0.01, 2);
  });
});
