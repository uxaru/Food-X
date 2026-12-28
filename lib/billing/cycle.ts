/**
 * Billing-cycle boundaries for tab customers.
 *
 * A weekly tab runs Monday to Sunday; a monthly tab runs to the last day of the
 * month. Both the customer-facing "settle by" date and the admin's settlement
 * cutoff are derived from here so the two can never drift apart — the customer
 * being told "settle by Sun 10 Aug" while the admin's Mark-all-paid reaches
 * further than that is how the current cycle's orders got swept into last
 * cycle's settlement.
 *
 * Everything here works in `TZ`, because `meal_date` is a local calendar day
 * with no time component: an order for the 17th is the 17th in the kitchen's
 * timezone regardless of where the server runs.
 */
import { formatInTimeZone } from "date-fns-tz";
import { TZ } from "@/lib/constants";

/** The arrangement a cycle applies to. Anything else has no cycle at all. */
export type CycleTerm = "weekly" | "monthly";

/** Today as a `YYYY-MM-DD` calendar day in the kitchen's timezone. */
export function todayInTz(now: Date = new Date()): string {
  return formatInTimeZone(now, TZ, "yyyy-MM-dd");
}

/**
 * Split a `YYYY-MM-DD` into parts. Deliberately string-based: constructing a
 * Date from a calendar day and reading it back is what introduces off-by-one-day
 * bugs when the server's zone is behind IST.
 */
function parts(iso: string): { y: number; m: number; d: number } {
  const [y, m, d] = iso.split("-").map(Number);
  return { y, m, d };
}

function toIso(y: number, m: number, d: number): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${y}-${p(m)}-${p(d)}`;
}

/** Day of week for a calendar day, 0 = Sunday. Zone-free by construction. */
function dayOfWeek(iso: string): number {
  const { y, m, d } = parts(iso);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function addDays(iso: string, days: number): string {
  const { y, m, d } = parts(iso);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() + days);
  return toIso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** Last calendar day of the month `iso` falls in. */
function endOfMonth(iso: string): string {
  const { y, m } = parts(iso);
  const t = new Date(Date.UTC(y, m, 0)); // day 0 of next month = last of this
  return toIso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/**
 * The last day of the most recently CLOSED cycle — the default cutoff for
 * settling a tab, and the whole point of this module.
 *
 * Weekly: the most recent Sunday on or before today. Run on a Monday it returns
 * yesterday, so that Monday's own order — which belongs to the week now running
 * and has not been billed — falls outside the settlement.
 *
 * Monthly: the last day of the previous month, unless today IS the last day of
 * this month, in which case the month has just closed and today is the boundary.
 *
 * No term (a pay-per-order customer) has no cycle to respect, so today stands.
 * The delivered guard in markCustomerOrdersPaid still applies to them.
 */
export function lastClosedCycleEnd(
  term: CycleTerm | null | undefined,
  today: string = todayInTz(),
): string {
  if (term === "weekly") {
    // Sunday (0) is itself the boundary; any other day walks back to it.
    return addDays(today, -dayOfWeek(today));
  }
  if (term === "monthly") {
    if (today === endOfMonth(today)) return today;
    // Still inside the running month, so the previous month is the closed one —
    // the day before the 1st of this month is its last day.
    const { y, m } = parts(today);
    return addDays(toIso(y, m, 1), -1);
  }
  return today;
}

/**
 * The END of the cycle currently running — the soft "settle by" target shown to
 * a customer who is mid-cycle. This is a forward-looking date, and is NOT a
 * settlement bound; use lastClosedCycleEnd for that.
 */
export function cycleEnd(term: CycleTerm, today: string = todayInTz()): string {
  if (term === "weekly") return addDays(today, (7 - dayOfWeek(today)) % 7);
  return endOfMonth(today);
}

/** "Sun 10 Aug" — the customer-facing label for a cycle end. */
export function formatCycleDay(iso: string): string {
  const { y, m, d } = parts(iso);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** Soft settle-by target for a tab: end of this week (weekly) / month (monthly). */
export function cycleEndLabel(term: CycleTerm, now: Date = new Date()): string {
  return formatCycleDay(cycleEnd(term, todayInTz(now)));
}
