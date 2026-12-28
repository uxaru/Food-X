import { describe, it, expect } from "vitest";
import { chooseVpa, type UpiAccount } from "./upiVpa";

function acc(vpa: string, sort_order = 0, name: string | null = null): UpiAccount {
  return { id: vpa, vpa, name, active: true, sort_order };
}

const ACCOUNTS: UpiAccount[] = [
  acc("alpha@upi", 0),
  acc("bravo@upi", 1),
  acc("charlie@upi", 2),
];

describe("chooseVpa", () => {
  it("returns null when no accounts configured", () => {
    expect(chooseVpa([], {}, 100, 50000)).toBeNull();
  });

  it("picks the only VPA when one fits and one is configured", () => {
    const picked = chooseVpa([ACCOUNTS[0]], { "alpha@upi": 0 }, 100, 50000);
    expect(picked).toEqual({ vpa: "alpha@upi", name: "Food X", degraded: false });
  });

  it("picks the least-used VPA among those that fit (load spreading)", () => {
    const totals = { "alpha@upi": 1000, "bravo@upi": 200, "charlie@upi": 500 };
    const picked = chooseVpa(ACCOUNTS, totals, 100, 50000);
    expect(picked?.vpa).toBe("bravo@upi");
    expect(picked?.degraded).toBe(false);
  });

  it("ties broken by env order (first configured wins at zero usage)", () => {
    const picked = chooseVpa(ACCOUNTS, {}, 100, 50000);
    expect(picked?.vpa).toBe("alpha@upi");
    expect(picked?.degraded).toBe(false);
  });

  it("skips VPAs whose remaining headroom is below the order amount", () => {
    // alpha at ₹49,950 → only ₹50 left. bravo at ₹40,000 → ₹10,000 left. order ₹100.
    const totals = { "alpha@upi": 49950, "bravo@upi": 40000, "charlie@upi": 49960 };
    const picked = chooseVpa(ACCOUNTS, totals, 100, 50000);
    // alpha and charlie don't fit. only bravo does.
    expect(picked?.vpa).toBe("bravo@upi");
    expect(picked?.degraded).toBe(false);
  });

  it("falls back to most-headroom + degraded when none fit", () => {
    // All over cap. order 50, limit 200, used: 190 / 195 / 180.
    const totals = { "alpha@upi": 190, "bravo@upi": 195, "charlie@upi": 180 };
    const picked = chooseVpa(ACCOUNTS, totals, 50, 200);
    expect(picked?.vpa).toBe("charlie@upi"); // 20 remaining is the most
    expect(picked?.degraded).toBe(true);
  });

  it("treats missing keys in totals as zero", () => {
    // bravo not in totals → 0 usage → it should win (least used).
    const totals = { "alpha@upi": 100, "charlie@upi": 50 };
    const picked = chooseVpa(ACCOUNTS, totals, 10, 50000);
    expect(picked?.vpa).toBe("bravo@upi");
    expect(picked?.degraded).toBe(false);
  });
});
