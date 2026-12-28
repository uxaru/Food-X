import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAnyGrant } from "@/lib/session";
import { verifyRiderUpiPayments } from "@/lib/db/ops";
import { bustCaches } from "@/lib/revalidate";

/**
 * Confirm that door-UPI money a rider reported actually arrived.
 *
 * The rider's own confirmation stops at 'received' — they are reporting a
 * payment they cannot prove, and only someone reading the VPA statement can say
 * it landed. This is that second pair of eyes, and it is the only thing that
 * moves such an order to 'paid'.
 *
 * Grant: `delivery` OR `billing`, matching /settle-stops. Reconciling what a
 * rider brought back is the delivery manager's job, and the billing side must
 * not lose an action it can already perform from the Payments page.
 */
const schema = z.object({
  // One rider's round, not a bulk backfill tool.
  order_ids: z.array(z.string().uuid()).min(1).max(100),
});

export async function POST(req: Request) {
  try {
    await requireAnyGrant(["delivery", "billing"]);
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
  try {
    const r = await verifyRiderUpiPayments({ order_ids: parsed.data.order_ids });
    bustCaches();
    // `skipped` carries its reason per order, so a stale screen can say what was
    // left alone rather than reporting a partial run as a complete one.
    return NextResponse.json({ ok: true, ...r });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
