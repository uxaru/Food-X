import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveAdmin, resolveRole } from "@/lib/roles";
import { setSession } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase/server";

const schema = z.object({
  phone: z.string().regex(/^\d{10}$/, "Phone must be 10 digits"),
  name: z.string().min(1).max(80).optional(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Bad request" }, { status: 400 });
  }
  const { phone, name } = parsed.data;
  let role = resolveRole(phone);

  const supabase = supabaseAdmin();

  // Riders added via /admin/riders live in the DB but their phones aren't in
  // the RIDER_PHONES env. Promote them to the rider role here so the session
  // resolves correctly. Inactive riders fall through and stay as customers.
  if (role === "customer") {
    const { data: riderRecord } = await supabase
      .from("riders")
      .select("id, active")
      .eq("phone", phone)
      .maybeSingle();
    if (riderRecord && (riderRecord as { active: boolean }).active) {
      role = "rider";
    }
  }

  if (role === "customer") {
    // Upsert a customer record so we have a stable id for sessions/orders.
    const { data: existing } = await supabase
      .from("customers")
      .select("id, name")
      .eq("phone", phone)
      .maybeSingle();

    let customerId: string;
    if (existing) {
      customerId = existing.id;
      if (name && !existing.name) {
        await supabase.from("customers").update({ name }).eq("id", customerId);
      }
    } else {
      const { data: created, error } = await supabase
        .from("customers")
        .insert({ phone, name: name ?? null })
        .select("id")
        .single();
      if (error || !created) {
        return NextResponse.json({ error: "Could not create customer" }, { status: 500 });
      }
      customerId = created.id;
    }

    await setSession({ role: "customer", phone, customerId });
  } else if (role === "admin") {
    const a = resolveAdmin(phone);
    await setSession({
      role: "admin",
      phone,
      grants: a.grants,
      isFullAdmin: a.isFullAdmin,
    });
  } else if (role === "rider") {
    // Resolve / create the rider record to get a stable rider_id.
    const { data: existing } = await supabase
      .from("riders")
      .select("id")
      .eq("phone", phone)
      .maybeSingle();
    let riderId: string;
    if (existing) {
      riderId = existing.id;
    } else {
      const { data: created, error } = await supabase
        .from("riders")
        .insert({ phone, name: name ?? `Rider ${phone.slice(-4)}`, active: true })
        .select("id")
        .single();
      if (error || !created) {
        return NextResponse.json({ error: "Could not create rider" }, { status: 500 });
      }
      riderId = created.id;
    }
    await setSession({ role: "rider", phone, riderId });
  }

  return NextResponse.json({ ok: true, role });
}
