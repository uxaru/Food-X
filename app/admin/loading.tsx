import { Skeleton } from "@/components/Skeleton";

/**
 * Shown instantly the moment you navigate to ANY admin page, while the server
 * fetches that page's data. The sidebar/layout stays put — only this content
 * area swaps to the skeleton — so every click gives immediate "loading…"
 * feedback instead of a frozen-looking screen. Covers all /admin/* routes that
 * don't define their own loading.tsx.
 */
export default function AdminLoading() {
  return (
    <div className="mx-auto max-w-5xl space-y-5" aria-busy="true" aria-live="polite">
      {/* Title block */}
      <div className="flex items-center gap-3">
        <Skeleton className="h-8 w-48" />
        <span className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-brand-green/30 border-t-brand-green" />
      </div>
      <Skeleton className="h-4 w-72" />

      {/* Stat cards (orders / payments / today pages) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-20 rounded-xl" />
        ))}
      </div>

      {/* List / table rows (orders, customers, dishes, etc.) */}
      <div className="space-y-2">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-14 rounded-lg" />
        ))}
      </div>

      <span className="sr-only">Loading…</span>
    </div>
  );
}
