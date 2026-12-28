import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { cloneMenu, getMenuDetailById } from "@/lib/db/menus";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  meal_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  meal_type: z.enum(["lunch", "dinner", "festival"]),
  title: z.string().min(1).max(120).optional(),
  cutoff_time: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional(),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireGrant("items");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Bad input" }, { status: 400 });
  }
  try {
    const cloned = await cloneMenu((await params).id, parsed.data);
    const detail = await getMenuDetailById(cloned.id);
    bustCaches();
    return NextResponse.json({ ok: true, menu_detail: detail });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
