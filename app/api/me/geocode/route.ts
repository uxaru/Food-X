import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { reverseGeocode } from "@/lib/geocode";

const schema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

/**
 * Server-side reverse-geocode proxy. Browsers can't set the User-Agent header
 * Nominatim requires, so we proxy through the server.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid lat/lng" }, { status: 400 });
  }
  const result = await reverseGeocode(parsed.data.lat, parsed.data.lng);
  if (!result) {
    return NextResponse.json({ error: "Could not look up that location." }, { status: 502 });
  }
  return NextResponse.json({ ok: true, ...result });
}
