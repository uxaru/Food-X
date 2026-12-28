import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAnyGrant } from "@/lib/session";
import { updateOrderAdmin } from "@/lib/db/ops";
import { bustCaches } from "@/lib/revalidate";

const itemSchema = z.object({
  dish_id: z.string().uuid().nullable().optional(),
  combo_id: z.string().uuid().nullable().optional(),
  label: z.string().min(1).max(120),
  quantity: z.number().int().positive().max(99),
  unit_price: z.number().min(0).max(10000),
});

const schema = z
  .object({
    rider_id: z.string().uuid().nullable().optional(),
    rider_override: z.boolean().optional(),
    payment_status: z
      .enum(["pending", "paid", "cod", "weekly", "monthly", "received", "handover"])
      .optional(),
    /** Real money method when marking paid — recorded so reports don't
     *  default a cash settlement to UPI. */
    paid_method: z.enum(["cash", "upi"]).optional(),
    delivery_status: z.enum(["queued", "out", "delivered", "canceled"]).optional(),
    delivery_method: z.enum(["pickup", "home_inhouse", "home_partner"]).optional(),
    cancel_reason: z.enum(["customer", "stockout", "address", "other"]).optional(),
    delivery_fee: z.number().min(0).max(10000).optional(),
    delivery_address: z.string().min(3).max(500).optional(),
    pincode: z.string().regex(/^\d{6}$/).nullable().optional(),
    items: z.array(itemSchema).max(40).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Empty patch")
  .refine(
    (v) => v.delivery_status === "canceled" || v.cancel_reason === undefined,
    "cancel_reason only allowed when canceling",
  );

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let session;
  try {
    // Used from both the Orders page (billing) and the Delivery board (delivery).
    session = await requireAnyGrant(["billing", "delivery"]);
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Bad input" }, { status: 400 });
  }
  // Moving money is a billing action. The `delivery` grant exists to work the
  // dispatch board — it must not be able to mark an order paid/received as a
  // side effect of touching a delivery. (bulk-update already requires billing.)
  if (parsed.data.payment_status !== undefined && !session.isFullAdmin && !session.grants.includes("billing")) {
    return NextResponse.json(
      { error: "Forbidden: billing grant required to change payment status" },
      { status: 403 },
    );
  }
  try {
    await updateOrderAdmin((await params).id, { ...parsed.data, recorded_by: session.phone });
    bustCaches();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
