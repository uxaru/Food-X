import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { riderMarkUpiPaid } from "@/lib/db/rider";
import { bustCaches } from "@/lib/revalidate";

// Rider confirms a door UPI payment (customer paid to a Food X VPA). Marks
// the order paid; does not affect the rider's cash-in-hand.
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  let session;
  try {
    session = await requireRole("rider");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { id } = await params;
  const r = await riderMarkUpiPaid({ riderId: session.riderId, orderId: id });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
  bustCaches();
  return NextResponse.json({ ok: true });
}
