import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { riderRecordCash } from "@/lib/db/rider";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  amount: z.number().positive().max(1_000_000),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let session;
  try {
    session = await requireRole("rider");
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
  const r = await riderRecordCash({
    riderId: session.riderId,
    orderId: (await params).id,
    amount: parsed.data.amount,
  });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
  bustCaches();
  return NextResponse.json({ ok: true });
}
