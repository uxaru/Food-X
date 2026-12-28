import { NextResponse } from "next/server";
import { requireGrant } from "@/lib/session";
import { restoreAllMenuItems } from "@/lib/db/menus";
import { bustCaches } from "@/lib/revalidate";

/**
 * Put every stopped dish on this campaign back on sale. Backs the amber bar's
 * "Restore all" — stopping dishes is easy to forget to undo, so undoing has to
 * be one tap. Same `items` grant as the per-dish toggle.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireGrant("items");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const restored = await restoreAllMenuItems((await params).id);
    bustCaches();
    return NextResponse.json({ ok: true, restored });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
