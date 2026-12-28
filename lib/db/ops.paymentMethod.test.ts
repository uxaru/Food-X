import { describe, it, expect } from "vitest";
import type { OrderRow } from "./ops";
import type { PaymentStatus } from "./types";

/**
 * Mirror of `paymentTypeLabel` in app/admin/orders/OrdersView.tsx.
 *
 * The chip lives in a client component that pulls in the whole admin view, so
 * the rule is restated here rather than imported. It is four lines; the thing
 * worth guarding is the rule, which a door UPI collection got wrong.
 */
function paymentTypeLabel(o: Pick<OrderRow, "payment_status" | "payment_term_snapshot" | "collected_method">) {
  switch (o.payment_status) {
    case "paid":
      return "UPI";
    case "received":
    case "handover":
      return o.collected_method === "upi" ? "UPI" : "COD";
    case "cod":
      return "COD";
    case "weekly":
      return "Weekly";
    case "monthly":
      return "Monthly";
    default:
      switch (o.payment_term_snapshot) {
        case "cod":
          return "COD";
        case "weekly":
          return "Weekly";
        case "monthly":
          return "Monthly";
        default:
          return "UPI";
      }
  }
}

const order = (
  payment_status: PaymentStatus,
  collected_method: "cash" | "upi" | null = null,
) => ({ payment_status, payment_term_snapshot: "prepaid" as const, collected_method });

describe("payment type on the orders listing", () => {
  it("shows a door UPI collection as UPI, not COD", () => {
    // The bug: 'received' was read as shorthand for "cash at the door", so a
    // rider who marked a customer paid by UPI saw the order chipped COD.
    expect(paymentTypeLabel(order("received", "upi"))).toBe("UPI");
  });

  it("still shows a door cash collection as COD", () => {
    expect(paymentTypeLabel(order("received", "cash"))).toBe("COD");
  });

  it("falls back to COD when no payment row says otherwise", () => {
    // Pre-0042 rows, or money recorded outside the payments table.
    expect(paymentTypeLabel(order("received", null))).toBe("COD");
  });

  it("applies the same rule once cash has been handed over", () => {
    expect(paymentTypeLabel(order("handover", "upi"))).toBe("UPI");
    expect(paymentTypeLabel(order("handover", "cash"))).toBe("COD");
  });

  it("leaves the statuses that never involve a door collection alone", () => {
    expect(paymentTypeLabel(order("paid"))).toBe("UPI");
    expect(paymentTypeLabel(order("cod"))).toBe("COD");
    expect(paymentTypeLabel(order("weekly"))).toBe("Weekly");
    expect(paymentTypeLabel(order("monthly"))).toBe("Monthly");
    expect(paymentTypeLabel(order("pending"))).toBe("UPI");
  });
});
