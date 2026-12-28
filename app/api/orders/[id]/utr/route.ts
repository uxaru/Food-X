import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { setOrderUtr } from "@/lib/db/orders";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({ utr: z.string().regex(/^\d{10,22}$/) });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role !== "customer") {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "UTR must be 10–22 digits." }, { status: 400 });
  }
  try {
    await setOrderUtr((await params).id, session.customerId, parsed.data.utr);
    bustCaches();
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("setOrderUtr", err);
    return NextResponse.json({ error: "Could not save UTR." }, { status: 500 });
  }
}
