import { describe, expect, it } from "vitest";
import { buildStatement, orderDue } from "./statement";

type O = { id: string; campaign: string; amount: number; cash_paid: number; upi_paid: number; settled: boolean };
const o = (over: Partial<O> & { id: string }): O => ({
  campaign: "Lunch 01-10",
  amount: 200,
  cash_paid: 0,
  upi_paid: 0,
  settled: false,
  ...over,
});
const settled = (x: O) => x.settled;

describe("orderDue", () => {
  it("is the full bill when nothing is paid", () => {
    expect(orderDue(o({ id: "a" }), false)).toBe(200);
  });
  it("asks only for the rest of a part-paid bill", () => {
    expect(orderDue(o({ id: "a", cash_paid: 50, upi_paid: 30 }), false)).toBe(120);
  });
  it("is zero once settled, or once the money covers it", () => {
    expect(orderDue(o({ id: "a" }), true)).toBe(0);
    expect(orderDue(o({ id: "a", upi_paid: 200 }), false)).toBe(0);
    expect(orderDue(o({ id: "a", upi_paid: 250 }), false)).toBe(0);
  });
});

describe("buildStatement", () => {
  it("lists only campaigns with money due, and totals only that", () => {
    const s = buildStatement(
      [
        o({ id: "1", campaign: "Lunch 01-10", settled: true }),
        o({ id: "2", campaign: "Lunch 01-10", amount: 150 }),
        o({ id: "3", campaign: "Dinner 02-10", settled: true }),
        o({ id: "4", campaign: "Lunch 03-10", amount: 300, cash_paid: 100 }),
        o({ id: "5", campaign: "Dinner 04-10", upi_paid: 200 }),
      ],
      settled,
    );
    expect(s.due).toBe(350);
    expect(s.dueLines).toBe("• Lunch 01-10 — ₹150 due\n• Lunch 03-10 — ₹200 due");
    expect(s.dueLines).not.toContain("settled");
    expect(s.dueLines).not.toContain("Dinner");
  });

  it("is empty when everything is settled, but the thank-you lines still list it all", () => {
    const s = buildStatement(
      [o({ id: "1", settled: true }), o({ id: "2", campaign: "Dinner 02-10", settled: true })],
      settled,
    );
    expect(s.due).toBe(0);
    expect(s.dueLines).toBe("");
    expect(s.allLines).toBe("• Lunch 01-10 — ₹200\n• Dinner 02-10 — ₹200");
  });
});
