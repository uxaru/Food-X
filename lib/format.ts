import type { MealType } from "./db/types";

export function rupee(n: number): string {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

const MEAL_LABELS: Record<MealType, string> = {
  lunch: "Lunch",
  dinner: "Dinner",
  festival: "Festival Special",
};

export function formatMealLabel(m: MealType): string {
  return MEAL_LABELS[m] ?? m;
}

/**
 * Format a "HH:MM" or "HH:MM:SS" 24-hour string as 12-hour clock with a
 * zero-padded hour and a leading-zero minute — e.g. "01:00 PM", "12:30 AM".
 * Falls through unchanged if the input doesn't look like a time.
 */
export function formatTime12(hm: string | null | undefined): string {
  if (!hm) return "";
  if (!/^\d{1,2}:\d{2}/.test(hm)) return hm;
  const [hStr, mStr] = hm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return hm;
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${h12.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")} ${period}`;
}
