import type { supabaseAdmin } from "../supabase/server";

/**
 * Run an `.in(column, ids)` query in batches.
 *
 * PostgREST puts the id list in the request URL, so past roughly 500 ids the
 * request is rejected — and the rejection is SILENT in code that does
 * `const { data } = await …` without checking `error`: the map comes back empty
 * and every caller quietly falls through to a default. That has now caused two
 * real defects (weekly/monthly customers mislabelled as pay-per-order, and an
 * all-zero revenue card), both of which looked like missing data rather than a
 * failed request.
 *
 * 200 per batch is comfortably inside the limit for UUID keys.
 */
export async function chunkedIn<T>(
  ids: string[],
  run: (batch: string[]) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  label = "chunkedIn",
): Promise<T[]> {
  if (ids.length === 0) return [];
  const out: T[] = [];
  const CHUNK = 200;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await run(ids.slice(i, i + CHUNK));
    if (error) {
      // Loud, not silent — a dropped batch means undercounted results.
      console.warn(`${label}: batch ${i / CHUNK} failed:`, error.message);
      continue;
    }
    out.push(...(((data as T[] | null) ?? [])));
  }
  return out;
}

/** Convenience alias so call sites read naturally. */
export type Admin = ReturnType<typeof supabaseAdmin>;
