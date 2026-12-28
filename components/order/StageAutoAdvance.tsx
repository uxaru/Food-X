"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { fromZonedTime } from "date-fns-tz";
import { TZ } from "@/lib/constants";

/**
 * Watches the cutoff timestamp for the current order and triggers a single
 * router.refresh() the moment it passes — so the order page swaps from
 * "Order confirmed / Cooking not yet started" to "In the kitchen / Cooking
 * started" without the customer having to reload.
 *
 * Mount only while the order is pre-cutoff (stage === "accepted"). Once the
 * stage flips to "cooking" on the server, the page no longer renders this
 * component and the timer goes away.
 */
export function StageAutoAdvance({
  mealDate,
  cutoffTime,
}: {
  mealDate: string;
  /** "HH:MM" or "HH:MM:SS" in the store timezone. */
  cutoffTime: string;
}) {
  const router = useRouter();

  useEffect(() => {
    const hm = cutoffTime.slice(0, 5);
    const wall = `${mealDate}T${hm}:00`;
    let cutoffUtc: Date;
    try {
      cutoffUtc = fromZonedTime(wall, TZ);
    } catch {
      return;
    }
    const delay = cutoffUtc.getTime() - Date.now();
    // Past cutoff already — the server should already be on the cooking
    // stage; bail rather than triggering an immediate refresh loop.
    if (delay <= 0) return;
    // Cap to ~24h to avoid scheduling a far-future timer for stale tabs that
    // somehow sit on a future date — the page will be reloaded long before
    // that, and setTimeout deltas this large lose precision anyway.
    const safeDelay = Math.min(delay, 24 * 60 * 60 * 1000);
    const t = window.setTimeout(() => {
      router.refresh();
    }, safeDelay + 1000); // tiny buffer so the server clock is unambiguously past
    return () => window.clearTimeout(t);
  }, [mealDate, cutoffTime, router]);

  return null;
}
