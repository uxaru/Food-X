import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { setUpiDailyLimit } from "@/lib/upiVpa";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  limit: z.number().int().positive().max(10_000_000),
});

export async function PATCH(req: Request) {
  try {
    await requireGrant("billing");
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
  try {
    await setUpiDailyLimit(parsed.data.limit);
    bustCaches();
    return NextResponse.json({ ok: true, limit: parsed.data.limit });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message ?? "Could not save limit" },
      { status: 400 },
    );
  }
}
