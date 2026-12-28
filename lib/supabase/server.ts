import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { timedFetch } from "../db/timing";

let _admin: SupabaseClient | null = null;

/** Server-only client using the service-role key. Never expose to the browser. */
export function supabaseAdmin(): SupabaseClient {
  if (_admin) return _admin;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Supabase server client missing env: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
    );
  }
  _admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    // Timing hangs off fetch so it covers .from(), .rpc() and storage alike, and
    // stays invisible to every call site. See lib/db/timing.ts.
    global: { fetch: timedFetch },
  });
  return _admin;
}
