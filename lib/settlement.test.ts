/**
 * Pins the collected → handed → confirmed chain rendered on all three screens.
 *
 * The rule worth guarding is that a stage lights only when it is COMPLETELY
 * done. A rider who handed over half their cash has not handed the day over,
 * and a chain that said otherwise would hide the shortfall these screens exist
 * to surface.
 */
import { describe, expect, it } from "vitest";
import { moneyTag, settlementRank, settlementStage } from "./settlement";

const receipt = (confirmed = false) => ({
  confirmed_at: confirmed ? "2026-08-16T18:00:00Z" : null,
});

describe("settlementStage", () => {
  it("is entirely off when the rider collected no cash", () => {
    expect(settlementStage(0, 0, [])).toEqual({
      collected: false,
      handed: false,
      confirmed: false,
    });
  });

  it("stops at collected while the cash is still with the rider", () => {
    expect(settlementStage(500, 0, [])).toEqual({
      collected: true,
      handed: false,
      confirmed: false,
    });
  });

  it("does NOT read as handed on a partial handover", () => {
    // 300 of 500 is exactly the case a lit "Handed" dot would bury.
    expect(settlementStage(500, 300, [receipt()]).handed).toBe(false);
  });

  it("reads as handed once all of it is in, but not confirmed", () => {
    expect(settlementStage(500, 500, [receipt()])).toEqual({
      collected: true,
      handed: true,
      confirmed: false,
    });
  });

  it("confirms only when every receipt for the day is signed off", () => {
    const partly = settlementStage(500, 500, [receipt(true), receipt(false)]);
    expect(partly.handed).toBe(true);
    expect(partly.confirmed).toBe(false);

    const all = settlementStage(500, 500, [receipt(true), receipt(true)]);
    expect(all.confirmed).toBe(true);
  });

  it("cannot be confirmed without being handed", () => {
    // A stray confirmed receipt that does not cover the cash must not skip the
    // middle stage — the chain is strictly ordered.
    expect(settlementStage(500, 100, [receipt(true)])).toEqual({
      collected: true,
      handed: false,
      confirmed: false,
    });
  });

  it("tolerates rounding either side of the handover", () => {
    expect(settlementStage(500, 499.995, [receipt(true)]).handed).toBe(true);
    // Over-remitting still counts as handed, never as a shortfall.
    expect(settlementStage(500, 600, [receipt(true)]).handed).toBe(true);
  });

  it("is not confirmed when the money is in but no receipt exists", () => {
    // Pre-0027 data: cash reconciled with no cash_handovers row behind it.
    expect(settlementStage(500, 500, []).confirmed).toBe(false);
  });
});

/**
 * The label sits directly under a rupee figure, so it must describe THAT figure.
 * These cases are drawn from 15 Aug 2026, the day where the old label produced
 * "₹4,530 STILL OUT" for a rider who was holding nothing.
 */
describe("moneyTag", () => {
  it("never says SETTLED for a rider who only collected online", () => {
    // Anbukarasi: ₹4,530 all by UPI, no cash ever in hand. Nothing was settled
    // because nothing had to be — and nothing is "still out" either.
    expect(
      moneyTag({ pending: 0, last_reason: null, cash_collected: 0, upi_collected: 4530 }),
    ).toBe("NO CASH");
  });

  it("says SETTLED only when cash was collected and handed over", () => {
    expect(
      moneyTag({ pending: 0, last_reason: null, cash_collected: 980, upi_collected: 3914 }),
    ).toBe("SETTLED");
  });

  it("says NOTHING when no money moved at all", () => {
    // Meenakshi Sundaram: stops assigned, none delivered, no money either way.
    expect(moneyTag({ pending: 0, last_reason: null, cash_collected: 0, upi_collected: 0 })).toBe(
      "NOTHING",
    );
  });

  it("leads with the amount owed", () => {
    expect(
      moneyTag({ pending: 470, last_reason: null, cash_collected: 470, upi_collected: 0 }),
    ).toBe("TO RECEIVE");
  });

  it("surfaces a shortfall reason instead of TO RECEIVE", () => {
    expect(
      moneyTag({ pending: 125, last_reason: "Change kept", cash_collected: 535, upi_collected: 0 }),
    ).toBe("CHANGE KEPT");
  });
});

describe("settlementRank", () => {
  it("puts money to collect first", () => {
    expect(settlementRank({ pending: 470, deliveries: 17 })).toBe(0);
  });

  it("ranks a rider who worked the round above one who did not", () => {
    expect(settlementRank({ pending: 0, deliveries: 24 })).toBe(1);
    expect(settlementRank({ pending: 0, deliveries: 0 })).toBe(2);
  });

  it("does not let stale assignments lift an empty rider up the list", () => {
    // Rajaraman on 15 Aug: 10 stops assigned, 0 delivered, no money. Ranking on
    // `assigned` used to float this above riders who had settled their cash.
    expect(settlementRank({ pending: 0, deliveries: 0 })).toBe(2);
  });

  it("orders a day the way the manager works it", () => {
    const day = [
      { name: "Anbukarasi", pending: 0, deliveries: 24 },
      { name: "Meenakshi Sundaram", pending: 0, deliveries: 0 },
      { name: "Rajaraman", pending: 0, deliveries: 0 },
      { name: "Chandramouli", pending: 0, deliveries: 32 },
      { name: "Karthick", pending: 470, deliveries: 17 },
      { name: "Ramesh", pending: 535, deliveries: 31 },
    ];
    const ordered = [...day]
      .sort(
        (a, b) =>
          settlementRank(a) - settlementRank(b) ||
          b.pending - a.pending ||
          b.deliveries - a.deliveries ||
          a.name.localeCompare(b.name),
      )
      .map((r) => r.name);
    expect(ordered).toEqual([
      "Ramesh", // owed, most first
      "Karthick",
      "Chandramouli", // worked, nothing owed
      "Anbukarasi",
      "Meenakshi Sundaram", // nothing to settle
      "Rajaraman",
    ]);
  });
});
