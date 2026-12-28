import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { listPaymentsCustomerOrders } from "@/lib/db/paymentsView";

/**
 * One customer's orders, for the sheet opened from a campaign card.
 *
 * The page itself only loads orders for the 50 customers it lists, so a
 * customer picked out of a campaign card is usually not among them. Rather than
 * widen the page read for every visit, the sheet asks for just this customer
 * when it opens — and narrows to the campaign it was opened from, so "Mark all
 * paid" settles that campaign and nothing else.
 */
const schema = z.object({
  customer_id: z.string().uuid(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Campaign title to scope to, or omitted for the whole range. */
  campaign: z.string().max(200).nullable().optional(),
});

export async function POST(req: Request) {
  try {
    await requireGrant("billing");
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
  const { customer_id, from, to, campaign } = parsed.data;
  try {
    const orders = await listPaymentsCustomerOrders(
      customer_id,
      { from, to },
      { campaign: campaign ?? "All" },
    );
    // null means migration 0035 is absent. The caller keeps whatever the page
    // already holds rather than blanking a sheet that was working.
    if (orders === null) return NextResponse.json({ ok: true, orders: null });
    return NextResponse.json({ ok: true, orders });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
