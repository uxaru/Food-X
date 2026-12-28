import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { setOrdersPrinted } from "@/lib/db/ops";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  order_ids: z.array(z.string().uuid()).min(1).max(500),
  /** false = "the roll ran out before these" — clears the stamp so they queue again. */
  printed: z.boolean().default(true),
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
  try {
    await setOrdersPrinted(parsed.data.order_ids, parsed.data.printed);
    bustCaches();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
