import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant, requireAnyGrant } from "@/lib/session";
import { createCustomer, listCustomers } from "@/lib/db/customers";
import { bustCaches } from "@/lib/revalidate";

export const dynamic = "force-dynamic";

/**
 * Server-side customer search for the new-order picker. Keeps the page light
 * (no 2.5k-row payload) and returns only matches. Used by call-in order entry,
 * so any order-capable grant may search.
 */
export async function GET(req: Request) {
  try {
    await requireAnyGrant(["billing", "items", "customers"]);
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
  if (q.length < 3) return NextResponse.json({ customers: [] });
  const customers = (await listCustomers(q, { limit: 50 })).rows;
  return NextResponse.json({ customers });
}

const schema = z.object({
  phone: z.string().regex(/^\d{10}$/),
  name: z.string().min(1).max(80),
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

export async function POST(req: Request) {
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
    const customer = await createCustomer(parsed.data);
    bustCaches();
    return NextResponse.json({ ok: true, customer });
  } catch (err) {
    const msg = (err as { message?: string; code?: string }).message ?? "Error";
    const dup = typeof msg === "string" && /duplicate|unique/i.test(msg);
    return NextResponse.json(
      { error: dup ? "A customer with this phone already exists." : msg },
      { status: dup ? 409 : 500 },
    );
  }
}
