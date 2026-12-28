import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { upsertPincodeFee } from "@/lib/db/pincodes";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  pincode: z.string().regex(/^\d{6}$/),
  fee: z.number().nonnegative(),
  default_rider_id: z.string().uuid().nullable().optional(),
});

export async function POST(req: Request) {
  try {
    await requireGrant("delivery_partners");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Bad input" }, { status: 400 });
  }
  try {
    await upsertPincodeFee(parsed.data);
    bustCaches();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
