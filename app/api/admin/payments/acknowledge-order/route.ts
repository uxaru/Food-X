import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { acknowledgeOrderPayment, revertOrderPayment } from "@/lib/db/ops";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  order_id: z.string().uuid(),
  method: z.enum(["cash", "upi"]).default("cash"),
  upi_utr: z
    .string()
    .regex(/^\d{10,22}$/)
    .nullable()
    .optional(),
  /** UPI account (VPA) that actually received the money — recorded so the
   *  order reconciles into the right account. */
  vpa: z.string().max(120).nullable().optional(),
  /** Take the acknowledgement back (the Payments page's Undo). */
  undo: z.boolean().optional(),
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
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Bad input" },
      { status: 400 },
    );
  }
  const { order_id, method, upi_utr, vpa, undo } = parsed.data;
  try {
    if (undo) {
      const r = await revertOrderPayment({ order_id });
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
      bustCaches();
      return NextResponse.json({ ok: true });
    }
    const r = await acknowledgeOrderPayment({
      order_id,
      method,
      upi_utr: upi_utr ?? null,
      vpa: vpa ?? null,
      recorded_by: session.phone,
    });
    bustCaches();
    return NextResponse.json({ ok: true, ...r });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
