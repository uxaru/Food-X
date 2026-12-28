import { NextResponse } from "next/server";
import { requireGrant } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getOrderScreenshotUrl } from "@/lib/db/orders";

// Returns a short-lived signed URL for the order's UPI payment screenshot.
// Gated on the "billing" grant — same access level as viewing the orders page.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireGrant("billing");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { id } = await params;
  const { data } = await supabaseAdmin()
    .from("orders")
    .select("upi_screenshot_path")
    .eq("id", id)
    .maybeSingle();
  const path = (data as { upi_screenshot_path: string | null } | null)?.upi_screenshot_path ?? null;
  if (!path) {
    return NextResponse.json({ error: "No screenshot uploaded for this order." }, { status: 404 });
  }
  const url = await getOrderScreenshotUrl(path);
  if (!url) {
    return NextResponse.json({ error: "Could not generate link." }, { status: 500 });
  }
  return NextResponse.json({ url });
}
