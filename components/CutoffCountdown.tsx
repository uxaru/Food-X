"use client";

import { useEffect, useState } from "react";
import { fromZonedTime } from "date-fns-tz";
import { TZ } from "@/lib/constants";
import { formatTime12 } from "@/lib/format";

/**
 * "07:00 PM · 2h 14m left" — live countdown to a menu's cutoff.
 *
 * Ticks every 30s. When < 1 hour remains the time-left fragment turns
 * urgent (rose). Once the cutoff has passed it shows "Cutoff passed" in a
 * muted tone. Pass `tone="dark"` when rendering on a dark surface so the
 * default muted greys stay readable.
 */
export function CutoffCountdown({
  mealDate,
  cutoffTime,
  tone = "light",
  showTimeLeft = true,
}: {
  /** "YYYY-MM-DD" — the order's meal_date */
  mealDate: string;
  /** "HH:MM" or "HH:MM:SS" — 24-hour wall time in Asia/Kolkata */
  cutoffTime: string;
  /** "light" for white backgrounds, "dark" for dark hero surfaces */
  tone?: "light" | "dark";
  /** When false, only the formatted cutoff is shown (no time-left line) */
  showTimeLeft?: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const hm = cutoffTime.slice(0, 5);
  const cutoffMs = fromZonedTime(`${mealDate}T${hm}:00`, TZ).getTime();
  const remaining = cutoffMs - now;
  const display = formatTime12(hm);

  const passed = remaining <= 0;
  const totalMin = passed ? 0 : Math.ceil(remaining / 60_000);
  const urgent = !passed && totalMin <= 60;

  const mutedTone = tone === "dark" ? "text-white/70" : "text-muted-foreground";
  const urgentTone = tone === "dark" ? "text-rose-300" : "text-rose-600";

  if (passed) {
    return <span className={mutedTone}>Cutoff passed</span>;
  }

  if (!showTimeLeft) {
    return <span className={mutedTone}>{display}</span>;
  }

  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  const left = h > 0 ? `${h}h ${m}m left` : `${m}m left`;

  return (
    <span className={urgent ? `font-semibold ${urgentTone}` : mutedTone}>
      {display} · {left}
    </span>
  );
}

