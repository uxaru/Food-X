import { NextResponse } from "next/server";
import { clearSession } from "@/lib/session";

export async function POST() {
  await clearSession();
  // Return JSON instead of a 303 — the client will hard-navigate after the
  // Set-Cookie has been applied, which avoids edge cases where a fetch with
  // redirect:"manual" caches the next page or doesn't apply the cookie.
  return NextResponse.json(
    { ok: true },
    { headers: { "Cache-Control": "no-store" } },
  );
}
