import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { deleteCustomer, updateCustomer } from "@/lib/db/customers";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  name: z.string().min(1).max(80).optional(),
  default_address: z.string().max(500).nullable().optional(),
  default_pincode: z
    .string()
    .regex(/^\d{6}$/)
    .nullable()
    .optional(),
  payment_term: z.enum(["cod", "weekly", "prepaid", "monthly"]).optional(),
  delivery_fee_override: z.number().nonnegative().nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  preferred_rider_id: z.string().uuid().nullable().optional(),
});

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireGrant("customers");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Bad input" }, { status: 400 });
  }
  try {
    const customer = await updateCustomer((await params).id, parsed.data);
    bustCaches();
    return NextResponse.json({ ok: true, customer });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireGrant("customers");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    await deleteCustomer((await params).id);
    bustCaches();
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = (err as Error).message ?? "";
    const fkBlocked =
      /foreign key|violates|23503|orders|payments/i.test(msg);
    return NextResponse.json(
      {
        error: fkBlocked
          ? "Customer has past orders or payments and can't be deleted. Their financial history must be preserved."
          : msg,
      },
      { status: fkBlocked ? 409 : 500 },
    );
  }
}
