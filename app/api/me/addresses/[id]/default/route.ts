import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { setDefaultAddress } from "@/lib/db/addresses";
import { bustCaches } from "@/lib/revalidate";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role !== "customer") {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }
  try {
    await setDefaultAddress((await params).id, session.customerId);
    bustCaches();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
