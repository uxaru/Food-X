import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { setMenuCutoffOverride } from "@/lib/db/menus";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  override: z.enum(["auto", "closed", "open"]),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireGrant("items");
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
    await setMenuCutoffOverride((await params).id, parsed.data.override);
    bustCaches();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
