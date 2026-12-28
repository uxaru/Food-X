import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { NoMenusForDateError, setRiderAvailability, setRiderMenuAvailability } from "@/lib/db/riders";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  // When menu_id is present, the toggle is scoped to that single campaign (the
  // delivery board). Without it, it applies to every menu on the date (roster).
  menu_id: z.string().uuid().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  available: z.boolean(),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireGrant("delivery_partners");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Bad input" }, { status: 400 });
  }
  try {
    const riderId = (await params).id;
    if (parsed.data.menu_id) {
      await setRiderMenuAvailability(
        riderId,
        parsed.data.menu_id,
        parsed.data.date,
        parsed.data.available,
      );
    } else {
      await setRiderAvailability(riderId, parsed.data.date, parsed.data.available);
    }
    bustCaches();
    return NextResponse.json({ ok: true });
  } catch (err) {
    // A date with no menu is the caller's problem to fix, not a server fault —
    // 409 so the UI shows the message instead of a generic failure.
    if (err instanceof NoMenusForDateError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
