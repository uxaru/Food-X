"use client";

import { useLinkStatus } from "next/link";
import { Spinner } from "./PendingOverlay";

/**
 * Swaps a nav item's emoji for a spinner the moment its `<Link>` is clicked.
 *
 * `useLinkStatus` (Next 15.3+) only reports status for the Link it is rendered
 * inside, which is exactly what we want: feedback lands on the item the user
 * actually clicked instead of a global bar, and it fires on click rather than
 * waiting for the server — so a 6s page still acknowledges in ~100ms.
 *
 * Must be rendered as a DESCENDANT of a `<Link>`; outside one it always reads
 * not-pending and silently degrades to the plain icon.
 */
export function LinkIcon({ emoji }: { emoji: string }) {
  const { pending } = useLinkStatus();
  return pending ? (
    <Spinner className="h-4 w-4" />
  ) : (
    <span className="text-base leading-none">{emoji}</span>
  );
}

/**
 * Dims a whole clickable card while its `<Link>` navigation is in flight — used
 * by the Orders roster, where the drill-down is a same-route search-param change
 * that `loading.tsx` never sees.
 */
export function LinkBusy({ children }: { children: React.ReactNode }) {
  const { pending } = useLinkStatus();
  return (
    <div className={pending ? "pointer-events-none opacity-60 transition-opacity" : undefined}>
      {children}
      {pending && (
        <span role="status" aria-live="polite" className="sr-only">
          Loading
        </span>
      )}
    </div>
  );
}

/**
 * Swaps a trailing chevron for a spinner. For compact "Manage →" affordances in
 * table rows, where there is no room for a label but the click still kicks off a
 * multi-second load.
 */
export function LinkArrow({ children }: { children: React.ReactNode }) {
  const { pending } = useLinkStatus();
  return pending ? <Spinner className="h-3 w-3" /> : <>{children}</>;
}

/** Inline "· Loading…" tag for cards that shouldn't dim wholesale. */
export function LinkPendingTag() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <span className="ml-2 inline-flex items-center gap-1 text-xs font-medium text-brand-green">
      <Spinner className="h-3 w-3" />
      Loading…
    </span>
  );
}
