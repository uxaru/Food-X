import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { markCustomerOrdersPaid, type SettleSkip } from "@/lib/db/ops";
import { bustCaches } from "@/lib/revalidate";

/**
 * `order_ids` is required: the caller settles exactly the orders it showed the
 * admin. Without it this endpoint settled the customer's entire history, so a
 * "Mark all paid" driven by a 30-day view wiped months of tab dues.
 *
 * `through_date` is required too, and deliberately has NO default. It is the last
 * day of the cycle being closed, and an id list alone did not bound this: the
 * sheet's ids run to today, so closing last week also swept the order for the
 * week still running. A client that omits it should fail loudly here rather than
 * fall back to settling everything it was handed.
 */
const schema = z.object({
  customer_ids: z.array(z.string().uuid()).min(1).max(100),
  order_ids: z.array(z.string().uuid()).min(1).max(1000),
  through_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "through_date must be a YYYY-MM-DD date"),
  method: z.enum(["cash", "upi"]).default("cash"),
  upi_utr: z.string().regex(/^\d{10,22}$/).nullable().optional(),
});

export async function POST(req: Request) {
  let session;
  try {
    session = await requireGrant("billing");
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
  const { customer_ids, order_ids, through_date, method, upi_utr } = parsed.data;
  let totalSettled = 0;
  let totalAmount = 0;
  /**
   * Orders the server refused, with the reason. Passed back so the screen can
   * say what was left on the tab — a refusal the admin never sees reads exactly
   * like the bug we are fixing, just in the other direction.
   */
  const skipped: SettleSkip[] = [];
  const failures: { customer_id: string; error: string }[] = [];
  for (const customer_id of customer_ids) {
    try {
      const r = await markCustomerOrdersPaid({
        customer_id,
        order_ids,
        through_date,
        method,
        upi_utr: upi_utr ?? null,
        recorded_by: session.phone,
      });
      totalSettled += r.settled;
      totalAmount += r.amount;
      skipped.push(...r.skipped);
    } catch (err) {
      failures.push({ customer_id, error: (err as Error).message });
    }
  }
  bustCaches();
  return NextResponse.json({
    ok: failures.length === 0,
    settled: totalSettled,
    amount: totalAmount,
    skipped,
    failures,
  });
}
