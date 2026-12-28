import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { createAddress, listAddresses } from "@/lib/db/addresses";
import { bustCaches } from "@/lib/revalidate";

const inputSchema = z.object({
  label: z.string().min(1).max(40),
  address: z.string().min(5).max(500),
  pincode: z.string().regex(/^\d{6}$/),
  landmark: z.string().max(200).nullable().optional(),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  is_default: z.boolean().optional(),
});

export async function GET() {
  const session = await getSession();
  if (!session || session.role !== "customer") {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }
  const addresses = await listAddresses(session.customerId);
  return NextResponse.json({ ok: true, addresses });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session || session.role !== "customer") {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }
  const parsed = inputSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Bad input" },
      { status: 400 },
    );
  }
  try {
    const address = await createAddress(session.customerId, parsed.data);
    bustCaches();
    return NextResponse.json({ ok: true, address });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
