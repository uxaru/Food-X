import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { settleOrders } from "@/lib/db/ops";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  order_ids: z.array(z.string().uuid()).min(1).max(500),
  method: z.enum(["upi", "cash"]),
});

export async function POST(req: Request) {
  let session;
  try {
    session = await requireRole("admin");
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
  const r = await settleOrders({
    orderIds: parsed.data.order_ids,
    method: parsed.data.method,
    recordedBy: session.phone,
  });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 500 });
  bustCaches();
  // `skipped` counts ids that were not delivered (or were cancelled) and so had
  // no money recorded against them. Reported, because a selection that partly
  // settled must not read as one that wholly settled.
  return NextResponse.json({ ok: true, settled: r.settled, skipped: r.skipped });
}
