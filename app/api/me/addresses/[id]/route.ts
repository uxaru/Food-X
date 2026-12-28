import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { deleteAddress, updateAddress } from "@/lib/db/addresses";
import { bustCaches } from "@/lib/revalidate";

const patchSchema = z.object({
  label: z.string().min(1).max(40).optional(),
  address: z.string().min(5).max(500).optional(),
  pincode: z.string().regex(/^\d{6}$/).optional(),
  landmark: z.string().max(200).nullable().optional(),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  is_default: z.boolean().optional(),
});

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role !== "customer") {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }
  const parsed = patchSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Bad input" },
      { status: 400 },
    );
  }
  try {
    const address = await updateAddress((await params).id, session.customerId, parsed.data);
    bustCaches();
    return NextResponse.json({ ok: true, address });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role !== "customer") {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }
  try {
    await deleteAddress((await params).id, session.customerId);
    bustCaches();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
