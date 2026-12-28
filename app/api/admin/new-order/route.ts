import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAnyGrant } from "@/lib/session";
import { createOrder } from "@/lib/db/orders";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  customer_id: z.string().uuid(),
  menu_id: z.string().uuid(),
  lines: z
    .array(
      z.object({
        kind: z.enum(["item", "combo"]),
        id: z.string().uuid(),
        quantity: z.number().int().min(1).max(50),
      }),
    )
    .min(1),
  delivery_address: z.string().min(5).max(500).optional(),
  pincode: z
    .string()
    .regex(/^\d{6}$/)
    .nullable()
    .optional(),
  delivery_choice: z.enum(["pickup", "home", "partner"]).default("home"),
  payment_status: z.enum(["pending", "paid", "cod", "weekly", "monthly"]),
  upi_utr: z
    .string()
    .regex(/^\d{10,22}$/)
    .nullable()
    .optional(),
});

export async function POST(req: Request) {
  let session;
  try {
    session = await requireAnyGrant(["billing", "items"]);
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Bad input" }, { status: 400 });
  }
  const body = parsed.data;
  // Both in-house home delivery and partner pickup go to the customer's door,
  // so both need an address + pincode. Only store pickup is exempt.
  const needsAddress = body.delivery_choice === "home" || body.delivery_choice === "partner";
  if (needsAddress && !body.delivery_address) {
    return NextResponse.json(
      { error: "Delivery address is required for home / partner delivery." },
      { status: 400 },
    );
  }
  if (needsAddress && !body.pincode) {
    return NextResponse.json(
      { error: "Pincode is required for home / partner delivery." },
      { status: 400 },
    );
  }
  try {
    const result = await createOrder({
      customerId: body.customer_id,
      menuId: body.menu_id,
      lines: body.lines.map((l) =>
        l.kind === "item"
          ? { kind: "item", menu_item_id: l.id, quantity: l.quantity }
          : { kind: "combo", menu_combo_id: l.id, quantity: l.quantity },
      ),
      delivery_address: body.delivery_address ?? "Pickup at store",
      pincode: body.pincode ?? null,
      deliveryChoice: body.delivery_choice,
      source: "admin",
      createdBy: session.phone,
      paymentStatusOverride: body.payment_status,
      upiUtr: body.upi_utr ?? null,
      bypassCutoff: true, // ops gets to handle late call-ins
    });
    if (!result.ok) {
      // Admin orders never go through the customer confirm-edit flow, but the
      // shared result type includes it — fall back safely.
      const error = "error" in result ? result.error : "Could not place order.";
      return NextResponse.json({ error }, { status: 400 });
    }
    bustCaches();
    return NextResponse.json({ ok: true, order_id: result.order_id });
  } catch (err) {
    console.error("POST /api/admin/new-order threw", err);
    return NextResponse.json(
      { error: `Order failed: ${(err as Error).message ?? "unexpected server error"}` },
      { status: 500 },
    );
  }
}
