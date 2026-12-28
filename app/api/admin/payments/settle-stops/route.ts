import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAnyGrant } from "@/lib/session";
import {
  acknowledgeOrderPayment,
  customerIdsForOrders,
  readOrderPaymentStates,
} from "@/lib/db/ops";
import { tabTermsForCustomers } from "@/lib/db/customers";
import { isTabOrder } from "@/lib/db/types";
import { bustCaches } from "@/lib/revalidate";

/**
 * Settle a batch of delivered-but-unpaid stops from the Delivery → Payment
 * rider sheet.
 *
 * This is the same acknowledgement the Payments page makes one order at a time;
 * it exists as a batch because the manager reconciling a rider's round is
 * looking at a handful of "Delivered · Not paid" stops at once, and doing them
 * singly is where a stop gets missed.
 *
 * Grant: `delivery` OR `billing`. Recording what a rider collected is part of
 * the handover workflow that already lives behind `delivery` (see
 * /api/admin/cash-handovers), and the billing side must not lose access to an
 * action it already has on its own page.
 */
const schema = z.object({
  // Capped: this is one rider's round, not a bulk backfill tool, and each id
  // costs a round-trip below.
  order_ids: z.array(z.string().uuid()).min(1).max(100),
  method: z.enum(["cash", "upi"]),
});

export async function POST(req: Request) {
  let session;
  try {
    session = await requireAnyGrant(["delivery", "billing"]);
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Bad input" },
      { status: 400 },
    );
  }
  const { order_ids, method } = parsed.data;

  /**
   * Tab stops are not settled from a rider's round, by anyone.
   *
   * This is the batch cousin of the door: it reconciles what a rider collected,
   * and a weekly/monthly customer never pays a rider. Their bill is closed by
   * admin from the Payments page when the cycle ends. The single-order Acknowledge
   * button still reaches `acknowledgeOrderPayment` directly and is unaffected —
   * that IS the admin path, and it stays deliberate and one at a time.
   *
   * Asked of the customer rather than the order, for the same reason the rider
   * guard is: a weekly customer whose stored arrangement is stale has orders that
   * read 'pending', and every field on such a row says pay-per-order.
   */
  const orderStates = await readOrderPaymentStates(order_ids);
  const customerIds = await customerIdsForOrders(order_ids);
  const tabTerms = await tabTermsForCustomers([...new Set(customerIds.values())]);
  const tabStops = order_ids.filter((id) => {
    const status = orderStates.get(id);
    if (status !== undefined && isTabOrder(status)) return true;
    const customerId = customerIds.get(id);
    return customerId !== undefined && tabTerms.has(customerId);
  });
  const blocked = new Set(tabStops);
  const settleable = order_ids.filter((id) => !blocked.has(id));

  let settled = 0;
  let amount = 0;
  // Already-paid orders come back `settled: false` rather than throwing, so a
  // stale screen re-submitting one is a no-op instead of a double payment.
  let skipped = 0;
  const failed: string[] = [];

  for (const id of settleable) {
    try {
      const r = await acknowledgeOrderPayment({
        order_id: id,
        method,
        recorded_by: session.phone,
      });
      if (r.settled) {
        settled += 1;
        amount += r.amount;
      } else {
        skipped += 1;
      }
    } catch (err) {
      console.warn("settle-stops:", id, (err as Error).message);
      failed.push(id);
    }
  }

  bustCaches();
  // A partial failure still reports what DID land — the manager needs to know
  // which stops are settled before deciding what to do about the rest.
  if (failed.length) {
    return NextResponse.json(
      {
        error: `${failed.length} of ${order_ids.length} could not be settled.`,
        settled,
        amount: Math.round(amount * 100) / 100,
        skipped,
        tab_stops: tabStops,
      },
      { status: 500 },
    );
  }
  return NextResponse.json({
    ok: true,
    settled,
    amount: Math.round(amount * 100) / 100,
    skipped,
    // Named separately from `skipped`: these were refused because they belong on
    // a customer's tab, not because they were already paid.
    tab_stops: tabStops,
    ...(tabStops.length
      ? {
          note: `${tabStops.length} ${tabStops.length === 1 ? "stop is" : "stops are"} on a weekly/monthly tab and were left for the Payments page.`,
        }
      : {}),
  });
}
