import type { OrderRow } from "@/lib/db/ops";
import type { CancelReason, PaymentStatus } from "@/lib/db/types";

/**
 * Money is in for this order.
 *
 * All three states mean the customer has paid; they differ only in where the
 * money has got to on our side. Testing `=== 'paid'` alone understated every
 * figure below the moment door collections started landing on 'received' — the
 * cash was counted through its payment rows, but a door UPI collection has no
 * cash row, so it fell out of `upiVerified` and reappeared as outstanding.
 */
function isSettled(s: PaymentStatus): boolean {
  return s === "paid" || s === "received" || s === "handover";
}

export type LifecycleSummary = {
  placed: number;
  queued: number;
  out: number;
  delivered: number;
  paid: number;
  canceled: number;
  unassigned: number;
  pendingUtr: number;
  byCancelReason: Record<CancelReason, number>;
  grossDelivered: number;
  collected: number;
};

export type MenuFunnel = {
  received: number;
  inKitchen: number;
  riderAssigned: number;
  onTheWay: number;
  delivered: number;
  paidAmount: number;
  grossAmount: number;
  /** Pickup orders not yet handed over (delivery_status !== delivered/canceled). */
  pickupActive: number;
  /** Partner-handed orders not yet delivered/canceled. */
  partnerActive: number;
};

export type CampaignPayment = {
  order_id: string | null;
  amount: number;
  method: "cash" | "upi";
};

export type CampaignPayments = {
  cashCollected: number;
  upiVerified: number;
  outstanding: number;
  grossAmount: number;
};

/**
 * Three-line payment summary for one campaign:
 * - cashCollected: sum of cash payment rows for these orders (rider has it)
 * - upiVerified:   total of paid orders minus cash already counted there
 *                  (covers UPI prepaid + admin-marked-paid digital settlements)
 * - outstanding:   gross − cash − upiVerified (what's still owed)
 *
 * The three values partition gross so cash + upi + outstanding ≈ gross
 * for non-canceled orders.
 */
export function summarizeCampaignPayments(
  orders: OrderRow[],
  payments: CampaignPayment[],
): CampaignPayments {
  const cashByOrder = new Map<string, number>();
  for (const p of payments) {
    if (p.method === "cash" && p.order_id) {
      cashByOrder.set(p.order_id, (cashByOrder.get(p.order_id) ?? 0) + Number(p.amount));
    }
  }

  let cashCollected = 0;
  let paidTotalSum = 0;
  let cashOnPaid = 0;
  let grossAmount = 0;

  for (const o of orders) {
    if (o.delivery_status === "canceled") continue;
    grossAmount += Number(o.total);
    const cash = cashByOrder.get(o.id) ?? 0;
    cashCollected += cash;
    if (isSettled(o.payment_status)) {
      paidTotalSum += Number(o.total);
      cashOnPaid += cash;
    }
  }

  const upiVerified = Math.max(0, paidTotalSum - cashOnPaid);
  const outstanding = Math.max(0, grossAmount - cashCollected - upiVerified);

  return { cashCollected, upiVerified, outstanding, grossAmount };
}

/**
 * Funnel-shaped per-menu lifecycle counts. Each stage is cumulative —
 * an order at stage N has also passed every prior stage. Canceled orders
 * are excluded from every stage except `received`.
 *
 * Rider-specific stages (riderAssigned, onTheWay) count ONLY in-house
 * deliveries — pickup and partner orders never see a Food X rider,
 * so they shouldn't inflate those numbers. Pickup and partner volumes
 * are tracked separately via `pickupActive` / `partnerActive`.
 */
export function summarizeMenuFunnel(orders: OrderRow[]): MenuFunnel {
  const out: MenuFunnel = {
    received: orders.length,
    inKitchen: 0,
    riderAssigned: 0,
    onTheWay: 0,
    delivered: 0,
    paidAmount: 0,
    grossAmount: 0,
    pickupActive: 0,
    partnerActive: 0,
  };
  for (const o of orders) {
    if (o.delivery_status === "canceled") continue;
    out.inKitchen++;
    out.grossAmount += Number(o.total);
    if (o.delivery_status === "delivered") out.delivered++;
    if (isSettled(o.payment_status)) out.paidAmount += Number(o.total);

    if (o.delivery_method === "pickup") {
      if (o.delivery_status !== "delivered") out.pickupActive++;
    } else if (o.delivery_method === "home_partner") {
      if (o.delivery_status !== "delivered") out.partnerActive++;
    } else {
      // home_inhouse — only these touch the rider workflow
      if (o.rider_id) out.riderAssigned++;
      if (o.delivery_status === "out" || o.delivery_status === "delivered") out.onTheWay++;
    }
  }
  return out;
}

export function summarizeLifecycle(orders: OrderRow[]): LifecycleSummary {
  const out: LifecycleSummary = {
    placed: orders.length,
    queued: 0,
    out: 0,
    delivered: 0,
    paid: 0,
    canceled: 0,
    unassigned: 0,
    pendingUtr: 0,
    byCancelReason: { customer: 0, stockout: 0, address: 0, other: 0 },
    grossDelivered: 0,
    collected: 0,
  };

  for (const o of orders) {
    if (o.delivery_status === "canceled") {
      out.canceled++;
      if (o.cancel_reason) out.byCancelReason[o.cancel_reason]++;
      continue;
    }
    if (o.delivery_status === "queued") out.queued++;
    if (o.delivery_status === "out") out.out++;
    if (o.delivery_status === "delivered") {
      out.delivered++;
      out.grossDelivered += Number(o.total);
    }
    if (isSettled(o.payment_status)) {
      out.paid++;
      out.collected += Number(o.total);
    }
    if (!o.rider_id) out.unassigned++;
    if (o.payment_status === "pending" && o.upi_utr) out.pendingUtr++;
  }
  return out;
}
