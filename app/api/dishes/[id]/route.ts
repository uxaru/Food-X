import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { updateDish } from "@/lib/db/dishes";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(500).nullable().optional(),
  icon: z.string().max(8).nullable().optional(),
  default_price: z.number().nonnegative().optional(),
  category: z
    .enum(["dinner", "lunch", "pickle_podi", "sweet_savory", "other"])
    .optional(),
  archived: z.boolean().optional(),
});

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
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
    const dish = await updateDish((await params).id, parsed.data);
    bustCaches();
    return NextResponse.json({ ok: true, dish });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
