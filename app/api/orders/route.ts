import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { createOrder } from "@/lib/db/orders";
import { updateCustomerProfile } from "@/lib/db/customers";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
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
  // Optional coordinates for the destination (from selected CustomerAddress).
  // When present, server can compute distance-based fee + decide whether
  // this is an in-house or partner-handled delivery.
  address_lat: z.number().gte(-90).lte(90).optional(),
  address_lng: z.number().gte(-180).lte(180).optional(),
  name: z.string().min(1).max(80).optional(),
  save_as_default: z.boolean().optional(),
  payment_method: z.enum(["prepaid", "cod", "weekly", "monthly"]).optional(),
  delivery_choice: z.enum(["pickup", "home", "partner"]).default("home"),
  /** Customer confirmed this cart should go into their existing order. */
  confirm_edit: z.boolean().optional(),
  /**
   * What the cart means when an order for this menu already exists.
   * "merge" — ordering again, so these lines are ADDED to it (the default the
   * cart sends). "replace" — the cart was loaded from that order to be edited,
   * so it already is the whole order.
   */
  on_existing: z.enum(["replace", "merge"]).optional(),
  /** Free-text delivery instruction (optional). */
  delivery_note: z.string().max(500).optional(),
});

export async function POST(req: Request) {
  const session = await getSession();
  if (!session || session.role !== "customer") {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  }
  const body = parsed.data;

  // Home (our rider) and partner (Porter/Uber/Dunzo) both deliver to an
  // address; only store pickup is exempt.
  const needsAddress = body.delivery_choice !== "pickup";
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

  // Keep customer name in sync if they entered it.
  if (body.name) {
    await updateCustomerProfile(session.customerId, { name: body.name }).catch(() => {});
  }

  const addressLatLng =
    body.address_lat != null && body.address_lng != null
      ? { lat: body.address_lat, lng: body.address_lng }
      : null;

  try {
    const result = await createOrder({
      customerId: session.customerId,
      menuId: body.menu_id,
      lines: body.lines.map((l) =>
        l.kind === "item"
          ? { kind: "item", menu_item_id: l.id, quantity: l.quantity }
          : { kind: "combo", menu_combo_id: l.id, quantity: l.quantity },
      ),
      delivery_address: body.delivery_address ?? "Pickup at store",
      pincode: body.pincode ?? null,
      addressLatLng,
      deliveryChoice: body.delivery_choice,
      saveAsDefault: body.save_as_default,
      source: "customer",
      createdBy: session.phone,
      paymentMethodOverride: body.payment_method,
      confirmEdit: body.confirm_edit,
      onExisting: body.on_existing,
      delivery_note: body.delivery_note ?? null,
    });

    if (!result.ok) {
      // Existing order for this menu — ask the customer to confirm overwrite.
      if ("needsConfirm" in result) {
        return NextResponse.json(
          { needsConfirm: true, existingOrderNo: result.existingOrderNo },
          { status: 200 },
        );
      }
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    bustCaches();
    return NextResponse.json({
      ok: true,
      order_id: result.order_id,
      total: result.total,
      payment_status: result.payment_status,
      edited: result.edited,
    });
  } catch (err) {
    // Log the real cause server-side; keep the customer-facing message generic.
    console.error("POST /api/orders threw", err);
    return NextResponse.json(
      { error: "Could not place order. Please try again." },
      { status: 500 },
    );
  }
}
