"use client";

import { useEffect, useState } from "react";

/**
 * A white veil + spinner drawn over the panel it wraps while a navigation is
 * in flight.
 *
 * `app/admin/loading.tsx` already covers CROSS-route navigation, but Next only
 * fires that boundary when the route segment changes. Every same-route
 * search-param change (campaign drill-down, date range, filter chips) resolves
 * against the already-settled boundary, so the screen just froze — on Payments
 * that was a 14s dead click with no feedback at all. This is the missing half.
 *
 * Mount it inside a `relative` container so it veils that panel rather than the
 * whole viewport.
 */
export function PendingOverlay({
  show,
  label = "Loading…",
  /** Held back so a fast navigation doesn't strobe the screen. */
  delayMs = 100,
}: {
  show: boolean;
  label?: string;
  delayMs?: number;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!show) {
      setVisible(false);
      return;
    }
    const t = setTimeout(() => setVisible(true), delayMs);
    return () => clearTimeout(t);
  }, [show, delayMs]);

  if (!visible) return null;

  return (
    <div
      // Non-interactive: the veil reports busy state, it does not trap focus or
      // swallow clicks, so Esc / browser-back still work mid-load.
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-20 flex items-start justify-center rounded-lg bg-white/75 pt-16 backdrop-blur-[1px]"
    >
      <span className="flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-medium text-brand-green shadow-md ring-1 ring-black/5">
        <Spinner />
        {label}
      </span>
    </div>
  );
}

/** The same spinner `app/admin/loading.tsx` uses, so both states look alike. */
export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <span
      className={`inline-block shrink-0 animate-spin rounded-full border-2 border-brand-green/30 border-t-brand-green ${className}`}
    />
  );
}

/**
 * Screen-reader half of the overlay. Kept separate because the veil itself is
 * `aria-hidden` — announcing from a decorative element would be ignored, and
 * putting `aria-live` on a node that mounts at the same moment it changes
 * doesn't reliably announce either. This stays mounted and flips its text.
 */
export function PendingAnnouncer({ show, label = "Loading" }: { show: boolean; label?: string }) {
  return (
    <span role="status" aria-live="polite" className="sr-only">
      {show ? label : ""}
    </span>
  );
}
