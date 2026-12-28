import { NextResponse } from "next/server";
import { requireGrant } from "@/lib/session";
import { deletePincodeFee } from "@/lib/db/pincodes";
import { bustCaches } from "@/lib/revalidate";

export async function DELETE(_req: Request, { params }: { params: Promise<{ pincode: string }> }) {
  try {
    await requireGrant("delivery_partners");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    await deletePincodeFee((await params).pincode);
    bustCaches();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
