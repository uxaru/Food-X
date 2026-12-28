import { NextResponse } from "next/server";
import { requireGrant } from "@/lib/session";
import { deleteMenu, getMenuDetailById } from "@/lib/db/menus";
import { bustCaches } from "@/lib/revalidate";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireGrant("items");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const menu = await getMenuDetailById((await params).id);
  if (!menu) {
    return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
  }
  return NextResponse.json({ menu });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireGrant("items");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const r = await deleteMenu((await params).id);
  if (!r.ok) {
    return NextResponse.json({ error: r.error }, { status: 409 });
  }
  bustCaches();
  return NextResponse.json({ ok: true });
}
