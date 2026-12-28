/**
 * Settlement vocabulary shared by the server readers and the three screens that
 * render the chain.
 *
 * Kept out of lib/db/handovers.ts deliberately: that module pulls in
 * supabase-js and the service-role client, and three "use client" components
 * need these helpers. Importing the DB module from the browser bundle would
 * ship a database client to every rider's phone to compute two booleans.
 */

/**
 * How far back the summary view looks. Matched to the admin Payments Drivers
 * card so both screens report the same money over the same window — they used
 * to answer "all time, delivered stops only" and "last 30 days, every stop",
 * which is how a 30-day figure came to exceed the lifetime one.
 */
export const SUMMARY_DAYS = 30;

/** Sentinel `date` for the summary view — also the `?date=` value in the URL. */
export const ALL_TIME = "all";

/**
 * Where a rider-day's cash has got to. Each stage is strictly the one before it
 * plus one more hand, so they are reported as booleans rather than a single
 * enum — a day can be collected and confirmed only by passing through handed.
 *
 *   collected  the rider took it at the door
 *   handed     the delivery manager took it off the rider
 *   confirmed  an admin checked it against the books
 */
export type SettlementStage = {
  collected: boolean;
  handed: boolean;
  confirmed: boolean;
};

/**
 * The label under a rider's amount on the Payment tab.
 *
 * Money only — this sits directly beneath a rupee figure and is read as
 * describing it. It briefly also carried "STILL OUT" (the rider has undelivered
 * stops), which produced rows like "₹4,530 STILL OUT" for a rider whose ₹4,530
 * had all arrived by UPI with nothing to hand over. Delivery progress belongs in
 * the row's subtitle, next to the delivery count.
 *
 * Structural parameter rather than `RiderSettlement`: that type lives in
 * lib/db/handovers.ts, which imports this module.
 */
export function moneyTag(r: {
  pending: number;
  last_reason: string | null;
  cash_collected: number;
  upi_collected: number;
}): string {
  // A short handover's reason replaces "TO RECEIVE" so the manager sees why
  // without opening the sheet.
  if (r.pending > 0) return (r.last_reason ?? "TO RECEIVE").toUpperCase();
  if (r.cash_collected > 0) return "SETTLED";
  if (r.upi_collected > 0) return "NO CASH";
  return "NOTHING";
}

/**
 * Sort tier for the rider list: what still needs doing, first.
 *
 *   0  money to collect from them
 *   1  worked the round, nothing owed
 *   2  no deliveries — nothing to settle at all
 *
 * Undelivered stops deliberately do NOT lift a rider up the list. 4,406 orders
 * have been assigned since June and never marked delivered, so ranking on that
 * floated riders with no deliveries and no money above riders who worked the
 * round and handed their cash over.
 */
export function settlementRank(r: { pending: number; deliveries: number }): number {
  if (r.pending > 0) return 0;
  if (r.deliveries > 0) return 1;
  return 2;
}

/**
 * Derive the chain for one rider-day.
 *
 * `handed` deliberately means ALL of it, not "a receipt exists": a rider who
 * handed over half of what they collected has not handed the day over, and a
 * half-lit chain that claimed otherwise would hide exactly the shortfall these
 * screens are for. `confirmed` likewise needs every receipt for the day signed
 * off, not just the latest one.
 */
export function settlementStage(
  cash: number,
  handed: number,
  receipts: { confirmed_at: string | null }[],
): SettlementStage {
  const collected = cash > 0.01;
  const fullyHanded = collected && handed >= cash - 0.01;
  return {
    collected,
    handed: fullyHanded,
    confirmed:
      fullyHanded && receipts.length > 0 && receipts.every((r) => r.confirmed_at !== null),
  };
}
