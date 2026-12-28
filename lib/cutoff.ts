import { fromZonedTime } from "date-fns-tz";
import { TZ } from "./constants";
import type { CutoffOverride } from "./db/types";

export function isPastCutoff(
  menu: { meal_date: string; cutoff_time: string; cutoff_override?: CutoffOverride },
  now: Date = new Date(),
): boolean {
  // Manual override short-circuits the time-based check.
  if (menu.cutoff_override === "closed") return true;
  if (menu.cutoff_override === "open") return false;

  // meal_date is "YYYY-MM-DD"; cutoff_time is "HH:MM" or "HH:MM:SS".
  const hm = menu.cutoff_time.slice(0, 5);
  const wall = `${menu.meal_date}T${hm}:00`;
  const cutoffUtc = fromZonedTime(wall, TZ);
  return now.getTime() >= cutoffUtc.getTime();
}
