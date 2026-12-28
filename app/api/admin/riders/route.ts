import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { createRider } from "@/lib/db/riders";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  name: z.string().min(1).max(80),
  phone: z.string().regex(/^\d{10}$/),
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
    const rider = await createRider(parsed.data);
    bustCaches();
    return NextResponse.json({ ok: true, rider });
  } catch (err) {
    const msg = (err as Error).message;
    const dup = /duplicate|unique/i.test(msg);
    return NextResponse.json(
      { error: dup ? "A rider with this phone already exists." : msg },
      { status: dup ? 409 : 500 },
    );
  }
}
