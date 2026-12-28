import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { confirmCashHandovers } from "@/lib/db/handovers";
import { bustCaches } from "@/lib/revalidate";

/**
 * The third settlement stage: an admin checking a handover against the books.
 *
 * Behind `billing` rather than `delivery` on purpose. The point of a third mark
 * is that a different pair of eyes sees the money — letting the same delivery
 * manager who recorded the handover also confirm it would make the stage
 * decorative. (Anyone holding both grants can still do both; that is an org
 * decision, not something this route can settle.)
 */
const schema = z.object({
  handover_ids: z.array(z.string().uuid()).min(1).max(200),
});

export async function POST(req: Request) {
  let session;
  try {
    session = await requireGrant("billing");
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

  const res = await confirmCashHandovers(parsed.data.handover_ids, session.phone);
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
  bustCaches();
  // `confirmed` can be short of what was asked when a receipt was already
  // confirmed by someone else — that is a no-op, not a failure.
  return NextResponse.json({ ok: true, confirmed: res.confirmed });
}
