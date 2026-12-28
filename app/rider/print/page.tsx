import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { listRiderFestivalStops, listRiderStops } from "@/lib/db/rider";
import { listRidersWithAvailability, todayInTz } from "@/lib/db/riders";
import { formatMealLabel } from "@/lib/format";
import type { ReceiptOrder } from "@/lib/printer/escpos";
import { RiderPrintView } from "./RiderPrintView";

export const dynamic = "force-dynamic";

/**
 * A rider's own bills for one day, ready to print in one run.
 *
 * Scoped by `session.riderId`, never by a query parameter — a rider can only
 * ever print the stops assigned to them. The date comes from the URL so the day
 * strip on the main screen can hand off whichever day is being looked at.
 *
 * Canceled stops are dropped: a bill for an order nobody is delivering is
 * wasted paper and confuses whoever is handed it.
 */
export default async function RiderPrintPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ date?: string; festival?: string; ids?: string }>;
}) {
  const searchParams = await searchParamsPromise;
  const session = await getSession();
  if (!session) redirect("/login?next=/rider/print");
  if (session.role !== "rider") redirect("/rider");

  const date = searchParams.date || todayInTz();
  // Festival bills print from their own run (?festival=1), never mixed into a
  // day's lunch/dinner bills.
  const festival = searchParams.festival === "1";
  const [stops, riders] = await Promise.all([
    festival ? listRiderFestivalStops(session.riderId) : listRiderStops(session.riderId, date),
    listRidersWithAvailability(date),
  ]);
  const self = riders.find((r) => r.id === session.riderId);
  const rider = self ? { name: self.name, phone: self.phone } : null;

  // RiderStop carries everything a bill needs except who is carrying it — that
  // is this session, so it is stamped on here rather than re-read per order.
  //
  // The joins are defaulted rather than trusted. PostgREST returns [] for an
  // empty to-many and the customer FK is NOT NULL, so neither should ever be
  // missing — but this page renders on a phone at a doorstep, and a bill with a
  // blank name beats a 500 that costs the rider the whole round.
  // ?ids= narrows a festival run to the bills the rider ticked in the Festival
  // list. Only ever filters the rider's own stops, so it cannot add anyone else's.
  const wanted = festival && searchParams.ids ? new Set(searchParams.ids.split(",")) : null;
  const live = stops.filter(
    (s) => s.delivery_status !== "canceled" && (!wanted || wanted.has(s.id)),
  );
  const toReceipt = (s: (typeof live)[number]): ReceiptOrder => ({
    id: s.id,
    order_no: s.order_no,
    meal_date: s.meal_date,
    meal_type: s.meal_type,
    created_at: s.created_at,
    delivery_address: s.delivery_address ?? "",
    pincode: s.pincode,
    delivery_note: s.delivery_note,
    subtotal: s.subtotal,
    delivery_fee: s.delivery_fee,
    total: s.total,
    payment_status: s.payment_status,
    vpa: s.vpa,
    customer: { name: s.customer?.name ?? null, phone: s.customer?.phone ?? "" },
    rider,
    items: s.items ?? [],
  });

  /**
   * Split the day into its campaigns, keyed on menu_id.
   *
   * A rider working lunch and dinner gets both rounds on one date, and printing
   * the lot after lunch has already gone out is a wasted roll. Grouping on
   * menu_id rather than meal_type is deliberate: 0003 dropped the unique
   * (meal_date, meal_type) constraint, so two lunch campaigns on one day are
   * possible and must stay separately printable.
   */
  const byMenu = new Map<string, typeof live>();
  for (const s of live) {
    const list = byMenu.get(s.menu_id);
    if (list) list.push(s);
    else byMenu.set(s.menu_id, [s]);
  }

  // Label with the meal name where that alone identifies the campaign, and fall
  // back to the campaign's own title when a day carries two of the same meal.
  const mealCounts = new Map<string, number>();
  for (const [, list] of byMenu) {
    const m = list[0].meal_type;
    mealCounts.set(m, (mealCounts.get(m) ?? 0) + 1);
  }

  const campaigns = [...byMenu.entries()].map(([id, list]) => {
    const meal = list[0].meal_type;
    return {
      id,
      label:
        (mealCounts.get(meal) ?? 0) > 1
          ? (list[0].menu_title ?? formatMealLabel(meal))
          : formatMealLabel(meal),
      orders: list.map(toReceipt),
    };
  });

  return (
    <RiderPrintView
      campaigns={campaigns}
      date={date}
      today={todayInTz()}
      riderName={rider?.name ?? null}
    />
  );
}
