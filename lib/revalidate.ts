import { revalidatePath } from "next/cache";

/**
 * Invalidate the entire app's RSC + data cache after a mutation.
 *
 * `router.refresh()` from the client alone is unreliable across Next 14.2 — the
 * page often shows stale data until the user hard-refreshes. Calling this from
 * every mutation API route guarantees the next render fetches fresh data,
 * regardless of which page the user navigates to.
 *
 * Cost: minimal — `force-dynamic` pages re-render anyway, static pages re-render once.
 */
export function bustCaches() {
  revalidatePath("/", "layout");
}
