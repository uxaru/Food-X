import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { adminMarkRiderHandover } from "@/lib/db/ops";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  rider_ids: z.array(z.string().uuid()).min(1).max(50),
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
  const failures: { rider_id: string; error: string }[] = [];
  let totalReconciled = 0;
  let totalSettled = 0;
  for (const rider_id of parsed.data.rider_ids) {
    try {
      const r = await adminMarkRiderHandover(rider_id);
      totalReconciled += r.reconciled;
      totalSettled += r.settled;
    } catch (err) {
      failures.push({ rider_id, error: (err as Error).message });
    }
  }
  bustCaches();
  return NextResponse.json({
    ok: failures.length === 0,
    reconciled: totalReconciled,
    settled: totalSettled,
    failures,
  });
}
