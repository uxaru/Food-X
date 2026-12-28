import { describe, it, expect } from "vitest";
import { isPastCutoff } from "./cutoff";

describe("isPastCutoff", () => {
  // All cutoffs are interpreted in Asia/Kolkata (TZ env or default).
  const lunch = { meal_date: "2026-04-25", cutoff_time: "07:00" };

  it("returns false well before cutoff", () => {
    // 2026-04-25 06:30 IST = 2026-04-25 01:00 UTC
    expect(isPastCutoff(lunch, new Date("2026-04-25T01:00:00Z"))).toBe(false);
  });

  it("returns true exactly at cutoff", () => {
    // 2026-04-25 07:00 IST = 2026-04-25 01:30 UTC
    expect(isPastCutoff(lunch, new Date("2026-04-25T01:30:00Z"))).toBe(true);
  });

  it("returns true well after cutoff", () => {
    expect(isPastCutoff(lunch, new Date("2026-04-25T08:00:00Z"))).toBe(true);
  });

  it("accepts cutoff_time with seconds (HH:MM:SS)", () => {
    const m = { meal_date: "2026-04-25", cutoff_time: "07:00:00" };
    expect(isPastCutoff(m, new Date("2026-04-25T01:29:00Z"))).toBe(false);
    expect(isPastCutoff(m, new Date("2026-04-25T01:30:00Z"))).toBe(true);
  });

  it("returns false on prior day even just before cutoff time", () => {
    // 2026-04-24 06:55 IST = 2026-04-24 01:25 UTC — day before
    expect(isPastCutoff(lunch, new Date("2026-04-24T01:25:00Z"))).toBe(false);
  });

  it("returns true regardless of time when cutoff_override is 'closed'", () => {
    // Well before cutoff — would normally be open
    const m = { ...lunch, cutoff_override: "closed" as const };
    expect(isPastCutoff(m, new Date("2026-04-25T01:00:00Z"))).toBe(true);
  });

  it("returns false regardless of time when cutoff_override is 'open'", () => {
    // Hours after cutoff — would normally be closed
    const m = { ...lunch, cutoff_override: "open" as const };
    expect(isPastCutoff(m, new Date("2026-04-25T08:00:00Z"))).toBe(false);
  });

  it("falls through to time-based check when cutoff_override is 'auto'", () => {
    const m = { ...lunch, cutoff_override: "auto" as const };
    expect(isPastCutoff(m, new Date("2026-04-25T01:00:00Z"))).toBe(false);
    expect(isPastCutoff(m, new Date("2026-04-25T08:00:00Z"))).toBe(true);
  });
});
