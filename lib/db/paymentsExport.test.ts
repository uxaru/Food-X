/** The payments report CSV: honours the Include choices and never touches the all-time scan. */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/session", () => ({
  requireGrant: async () => ({ isFullAdmin: false, grants: ["billing"] }),
}));
const listPaymentsPage = vi.hoisted(() => vi.fn())
listPaymentsPage.mockImplementation(async () => ({
  summary: { revenue: 300, collected: 100, customerCount: 2, driverCash: 0, driverUpi: 0, driverHanded: 0, driverDue: 0 },
  customers: [
    { id: "c1", name: "Asha", phone: "9000000001", total: 200, unpaid: 200, unpaid_count: 1, order_count: 1, is_subscription: false, campaign: "Lunch" },
    { id: "c2", name: "Ravi, K", phone: "9000000002", total: 100, unpaid: 0, unpaid_count: 0, order_count: 1, is_subscription: false, campaign: "Lunch" },
  ],
  orders: [
    { id: "o1", order_no: "FX26001", meal_date: "2026-12-20", customer_name: "Asha", customer_phone: "9000000001", campaign: "Lunch", items: "2× Sambar", amount: 200, paid_method: null, mode: "UPI" },
    { id: "o2", order_no: "FX26002", meal_date: "2026-12-20", customer_name: "Ravi, K", customer_phone: "9000000002", campaign: "Lunch", items: "1× Rasam", amount: 100, paid_method: "Cash", mode: "Cash" },
  ],
}));
vi.mock("@/lib/db/paymentsView", () => ({ listPaymentsPage }));
vi.mock("@/lib/db/ops", () => {
  const scan = () => { throw new Error("all-time scan must not run"); };
  return {
  campaignPaymentBreakdown: scan, customerOutstanding: scan, dailySalesByDay: scan,
  dailySalesSummary: scan, listAdminOrders: scan, listPayments: scan, revenueByCampaign: scan,
  riderCashHolding: scan, riderPerformanceInRange: scan, salesByGranularity: scan,
  };
});

import { GET } from "../../app/api/admin/payments/export/route";

const get = (qs: string) => GET(new Request(`http://x/api/admin/payments/export?report=payments&from=2026-12-01&to=2026-12-28&${qs}`));

describe("payments report export", () => {
  it("downloads a CSV with customers, order lines and status, no phones by default", async () => {
    const res = await get("");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/attachment; filename="foodx-payments-2026-12-01_to_2026-12-28\.csv"/);
    const t = await res.text();
    expect(t).toContain("=== Summary ===");
    expect(t).toContain('"Ravi, K"');
    expect(t).toContain("FX26001");
    expect(t).toContain("Unpaid");
    expect(t).toContain("Paid (Cash)");
    expect(t).not.toContain("9000000001");
  });

  it("passes the screen's filters through and honours Include", async () => {
    const res = await get("tab=unpaid&mode=UPI&campaign=Lunch&contacts=1&orders=0&summary=0");
    const t = await res.text();
    expect(listPaymentsPage).toHaveBeenLastCalledWith(
      { from: "2026-12-01", to: "2026-12-28" },
      expect.objectContaining({ tab: "unpaid", mode: "UPI", campaign: "Lunch" }),
    );
    expect(t).toContain("9000000001");
    expect(t).not.toContain("=== Order lines ===");
    expect(t).not.toContain("=== Summary ===");
  });
});
