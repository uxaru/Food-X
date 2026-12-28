import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { recordCashPayment, recordUpiPayment } from "@/lib/db/ops";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  customer_id: z.string().uuid(),
  order_id: z.string().uuid().nullable().optional(),
  amount: z.number().positive(),
  method: z.enum(["upi", "cash"]),
  upi_utr: z.string().regex(/^\d{10,22}$/).nullable().optional(),
});

export async function POST(req: Request) {
  let session;
  try {
    session = await requireGrant("billing");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Bad input" }, { status: 400 });
  }
  const body = parsed.data;
  try {
    if (body.method === "cash") {
      await recordCashPayment({
        customer_id: body.customer_id,
        order_id: body.order_id ?? null,
        amount: body.amount,
        recorded_by: session.phone,
      });
    } else {
      if (!body.upi_utr && !body.order_id) {
        // Weekly settlement via UPI with no per-order UTR is allowed — just mark as upi.
      }
      await recordUpiPayment({
        customer_id: body.customer_id,
        order_id: body.order_id ?? (null as unknown as string),
        amount: body.amount,
        upi_utr: body.upi_utr ?? "",
        recorded_by: session.phone,
      });
    }
    bustCaches();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
