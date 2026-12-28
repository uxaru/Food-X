import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { createUpiAccount, listUpiAccounts } from "@/lib/upiVpa";
import { bustCaches } from "@/lib/revalidate";

const createSchema = z.object({
  vpa: z.string().min(3).max(120),
  name: z.string().trim().max(80).optional().nullable(),
  active: z.boolean().optional(),
  sort_order: z.number().int().optional(),
});

export async function GET() {
  try {
    await requireGrant("billing");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const accounts = await listUpiAccounts();
  return NextResponse.json({ accounts });
}

export async function POST(req: Request) {
  try {
    await requireGrant("billing");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = createSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Bad input" },
      { status: 400 },
    );
  }
  try {
    const account = await createUpiAccount(parsed.data);
    bustCaches();
    return NextResponse.json({ ok: true, account });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message ?? "Could not add UPI ID" },
      { status: 400 },
    );
  }
}
