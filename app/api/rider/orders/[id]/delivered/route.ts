import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { riderMarkDelivered, riderUndeliver } from "@/lib/db/rider";
import { bustCaches } from "@/lib/revalidate";

/**
 * Marking delivered records ONLY that the food arrived — it never moves money.
 *
 * This route used to accept a `mode` and settle at the door through
 * `riderDeliverWithPayment`. That path is gone: it could record a payment and
 * flip `payment_status` as a side effect of a delivery, which is what kept
 * knocking weekly/monthly orders off the customer's tab. Money is recorded
 * separately via /collected and /upi-paid, and only for per-order customers.
 *
 * The body is rejected rather than ignored, so a stale client fails loudly
 * instead of silently getting different behaviour than it asked for.
 */
const schema = z.strictObject({});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let session;
  try {
    session = await requireRole("rider");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const orderId = (await params).id;
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          "Marking delivered does not take a payment mode. Record payment separately.",
      },
      { status: 400 },
    );
  }
  const r = await riderMarkDelivered(session.riderId, orderId);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
  bustCaches();
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  let session;
  try {
    session = await requireRole("rider");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const r = await riderUndeliver(session.riderId, (await params).id);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
  bustCaches();
  return NextResponse.json({ ok: true });
}
