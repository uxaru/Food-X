import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { NoMenusForDateError, setRiderAvailability } from "@/lib/db/riders";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  available: z.boolean(),
});

export async function POST(req: Request) {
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
  try {
    await setRiderAvailability(session.riderId, parsed.data.date, parsed.data.available);
    bustCaches();
    return NextResponse.json({ ok: true });
  } catch (err) {
    // Same as the admin route: no menu that day means there is nothing to store,
    // which the rider must see rather than have their switch quietly revert.
    if (err instanceof NoMenusForDateError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
