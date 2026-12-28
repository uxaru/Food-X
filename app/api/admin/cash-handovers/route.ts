import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { recordCashHandover } from "@/lib/db/handovers";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  rider_id: z.string().uuid(),
  /** The round the cash belongs to, not today. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amount: z.number().positive(),
  reason: z.string().trim().min(1).max(120).nullable().optional(),
  note: z.string().trim().max(400).nullable().optional(),
  /** How the money came back — notes in hand, or transferred online. */
  method: z.enum(["cash", "upi"]).nullable().optional(),
  /**
   * The stops this receipt covers, when the manager picked specific orders
   * instead of typing a day total. Their presence turns off the shortfall
   * rule: settling two stops is not "short", the rest is just not in yet.
   */
  order_ids: z.array(z.string().uuid()).max(200).optional(),
});

export async function POST(req: Request) {
  let session;
  try {
    session = await requireGrant("delivery");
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
  const { rider_id, date, amount, reason, note, method, order_ids } = parsed.data;
  // recordCashHandover re-derives `pending` from the database and rejects a
  // short handover with no reason — the client's disabled CTA is a convenience,
  // not the enforcement point.
  const res = await recordCashHandover({
    riderId: rider_id,
    date,
    amount,
    reason: reason ?? null,
    note: note ?? null,
    receivedBy: session.phone,
    method: method ?? null,
    orderIds: order_ids ?? [],
  });
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
  bustCaches();
  return NextResponse.json({ ok: true });
}
