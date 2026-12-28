import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { setOrderPaymentMethodCod, setOrderPaymentMethodOnline } from "@/lib/db/orders";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({ method: z.enum(["cod", "online"]) });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role !== "customer") {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payment method." }, { status: 400 });
  }
  const { id } = await params;
  const result =
    parsed.data.method === "cod"
      ? await setOrderPaymentMethodCod(id, session.customerId)
      : await setOrderPaymentMethodOnline(id, session.customerId);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  bustCaches();
  return NextResponse.json({ ok: true });
}
