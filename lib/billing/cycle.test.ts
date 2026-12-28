/**
 * The settlement cutoff is the one thing standing between "close last week" and
 * "sweep the week that is still running", so every boundary case is pinned here.
 */
import { describe, expect, it } from "vitest";
import {
  cycleEnd,
  cycleEndLabel,
  formatCycleDay,
  lastClosedCycleEnd,
} from "./cycle";

describe("lastClosedCycleEnd — weekly", () => {
  it("returns yesterday when run on a Monday, so Monday's own order is excluded", () => {
    // 2026-08-17 is a Monday; the week that just closed ended Sunday the 16th.
    expect(lastClosedCycleEnd("weekly", "2026-08-17")).toBe("2026-08-16");
  });

  it("returns the Sunday itself when run on a Sunday", () => {
    expect(lastClosedCycleEnd("weekly", "2026-08-16")).toBe("2026-08-16");
  });

  it("walks back to the most recent Sunday from mid-week", () => {
    expect(lastClosedCycleEnd("weekly", "2026-08-20")).toBe("2026-08-16"); // Thu
    expect(lastClosedCycleEnd("weekly", "2026-08-22")).toBe("2026-08-16"); // Sat
  });

  it("crosses a month boundary", () => {
    // 2026-09-01 is a Tuesday; the closed week ended Sunday 30 August.
    expect(lastClosedCycleEnd("weekly", "2026-09-01")).toBe("2026-08-30");
  });
});

describe("lastClosedCycleEnd — monthly", () => {
  it("returns the last day of the previous month from mid-month", () => {
    expect(lastClosedCycleEnd("monthly", "2026-08-17")).toBe("2026-07-31");
  });

  it("returns the previous month's end on the 1st", () => {
    expect(lastClosedCycleEnd("monthly", "2026-08-01")).toBe("2026-07-31");
  });

  it("returns today when today is the last day of the month", () => {
    expect(lastClosedCycleEnd("monthly", "2026-08-31")).toBe("2026-08-31");
  });

  it("handles February in a leap year", () => {
    expect(lastClosedCycleEnd("monthly", "2028-03-05")).toBe("2028-02-29");
    expect(lastClosedCycleEnd("monthly", "2028-02-29")).toBe("2028-02-29");
  });

  it("crosses a year boundary", () => {
    expect(lastClosedCycleEnd("monthly", "2027-01-04")).toBe("2026-12-31");
  });
});

describe("lastClosedCycleEnd — no term", () => {
  it("leaves a pay-per-order customer at today, having no cycle to respect", () => {
    expect(lastClosedCycleEnd(null, "2026-08-17")).toBe("2026-08-17");
    expect(lastClosedCycleEnd(undefined, "2026-08-17")).toBe("2026-08-17");
  });
});

describe("cycleEnd — the forward-looking target", () => {
  it("points at the coming Sunday, not the one just gone", () => {
    expect(cycleEnd("weekly", "2026-08-17")).toBe("2026-08-23");
    expect(cycleEnd("weekly", "2026-08-16")).toBe("2026-08-16");
  });

  it("points at the end of the running month", () => {
    expect(cycleEnd("monthly", "2026-08-17")).toBe("2026-08-31");
  });

  it("never returns a date before today", () => {
    for (const day of ["2026-08-16", "2026-08-17", "2026-08-20", "2026-08-22"]) {
      expect(cycleEnd("weekly", day) >= day).toBe(true);
      expect(cycleEnd("monthly", day) >= day).toBe(true);
    }
  });
});

describe("labels", () => {
  it("formats a calendar day without shifting it", () => {
    expect(formatCycleDay("2026-08-16")).toBe("Sun 16 Aug");
  });

  it("labels the running cycle's end", () => {
    // 2026-08-17T04:00Z is mid-morning IST on Monday the 17th.
    expect(cycleEndLabel("weekly", new Date("2026-08-17T04:00:00Z"))).toBe(
      "Sun 23 Aug",
    );
  });

  it("does not shift the day for a UTC instant that is already tomorrow in IST", () => {
    // 23:00Z on the 16th is 04:30 IST on the 17th — a Monday, so the coming
    // Sunday is the 23rd. Reading this as the 16th would label it "Sun 16 Aug".
    expect(cycleEndLabel("weekly", new Date("2026-08-16T23:00:00Z"))).toBe(
      "Sun 23 Aug",
    );
  });
});
