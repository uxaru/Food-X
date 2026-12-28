import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { setMenuItemSoldOut } from "@/lib/db/menus";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({ soldOut: z.boolean() });

// Manually mark one dish sold-out (or available) for a live campaign, without
// closing the whole campaign. Same "items" grant as the menu compose + cutoff
// controls. `id` (menu id) is in the path for clarity; the update keys on the
// globally-unique menu_items.id.
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string; itemId: string }> },
) {
  try {
    await requireGrant("items");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = schema.safeParse(await _req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Bad input" },
      { status: 400 },
    );
  }
  try {
    const { itemId } = await params;
    await setMenuItemSoldOut(itemId, parsed.data.soldOut);
    bustCaches();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
