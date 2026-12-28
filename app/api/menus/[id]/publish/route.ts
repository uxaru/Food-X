import { NextResponse } from "next/server";
import { requireGrant } from "@/lib/session";
import { publishMenu, unpublishMenu } from "@/lib/db/menus";
import { bustCaches } from "@/lib/revalidate";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireGrant("items");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "publish";
  try {
    if (action === "unpublish") {
      await unpublishMenu((await params).id);
    } else {
      await publishMenu((await params).id);
    }
    bustCaches();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
