import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { runAutoAssign } from "@/lib/db/assignmentService";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  menu_id: z.string().uuid(),
});

export async function POST(req: Request) {
  try {
    await requireGrant("delivery");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Bad input" }, { status: 400 });
  }
  try {
    const changed = await runAutoAssign(parsed.data.menu_id);
    bustCaches();
    return NextResponse.json({ ok: true, changed });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
