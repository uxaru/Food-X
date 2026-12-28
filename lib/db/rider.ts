import { supabaseAdmin } from "../supabase/server";
import { tabTermsForCustomers } from "./customers";
import { riderAccessMap } from "./riders";
import { isTabOrder } from "./types";
import type {
  DeliveryMethod,
  DeliveryPaymentMode,
  DeliveryStatus,
  MealType,
  PaymentStatus,
  PaymentTerm,
} from "./types";

export type RiderStop = {
  id: string;
  /** Bill number shown on the stop card. Null on orders created before it existed. */
  order_no: string | null;
  meal_date: string;
  meal_type: MealType;
  /**
   * The campaign this stop belongs to.
   *
   * Not the same question as `meal_type`: 0003 dropped the unique
   * (meal_date, meal_type) constraint, so one day can carry several campaigns
   * even within a single meal type. This is what separates "lunch is done, now
   * print dinner" into two runs.
   */
  menu_id: string;
  /** The campaign's name, e.g. "Dinner menu 29-08-26". Null only if the join fails. */
  menu_title: string | null;
  /** When the order was placed. Printed on the bill; not shown on the stop card. */
  created_at: string;
  /** UPI account the order reconciles into, printed on an unpaid bill. */
  vpa: string | null;
  delivery_address: string;
  pincode: string | null;
  /** Customer's free-text delivery instruction, if any. */
  delivery_note: string | null;
  total: number;
  subtotal: number;
  delivery_fee: number;
  payment_status: PaymentStatus;
  payment_term_snapshot: PaymentTerm;
  delivery_status: DeliveryStatus;
  delivery_payment_mode: DeliveryPaymentMode | null;
  /** 'pickup' / 'home_partner' stops reach a rider only through can_pickup /
   *  can_partner (migration 0044); everything else is an ordinary delivery. */
  delivery_method: DeliveryMethod;
  customer: { id: string; name: string | null; phone: string };
  items: { label: string; quantity: number; unit_price: number }[];
  collected_so_far: number;
  /**
   * A payment on this order was recorded by this rider. `payment_status` alone
   * can't tell an upfront UPI payment from one the rider took at the door —
   * both land on "paid" — so this is what separates PREPAID from COLLECTED.
   */
  collected_by_rider: boolean;
  /**
   * How the rider took the money at the door, or null if they did not.
   *
   * `payment_status` no longer answers this: a door UPI collection and a door
   * cash collection both land on 'received', so the stop card would read "Paid
   * in cash" for money that went straight to a Food X VPA.
   */
  collected_method: "cash" | "upi" | null;
  /**
   * The CUSTOMER's tab arrangement, or null if they pay per order.
   *
   * Not the same question as `payment_status`. A weekly customer whose record
   * still says 'prepaid' gets orders created as 'pending' — a stop that looks
   * per-order in every field while belonging to a tab. This is the field that
   * knows better, and it is what decides whether the rider is offered a payment
   * action at all.
   */
  tab_term: "weekly" | "monthly" | null;
};

/**
 * Payment statuses a rider is allowed to settle at the door.
 *
 * 'weekly' and 'monthly' are deliberately absent. A subscription order is billed
 * on the customer's tab and settled by admin; letting a rider close it out is
 * what repeatedly wiped monthly tabs to zero. The UI already hides the pay sheet
 * for those stops — this is the server saying the same thing, so a stale tab or
 * a replayed request cannot get around it.
 */
const RIDER_SETTLEABLE: PaymentStatus[] = ["pending", "cod"];

const TAB_ORDER_ERROR =
  "This stop is on the customer's weekly/monthly tab — no payment is collected at the door.";

/**
 * May a rider record money against this stop?
 *
 * Refuses on the CUSTOMER's arrangement as well as the order's own status. The
 * order status alone was not enough: a weekly customer whose record still reads
 * 'prepaid' gets orders created as 'pending', which `isTabOrder` cannot see and
 * `RIDER_SETTLEABLE` permits — so their stop said COLLECT UPI and riders settled
 * a tab order at the door, taking it off the bill it belonged on. 35 live
 * customers are in that state.
 *
 * A weekly/monthly customer is never collected from at the door, whatever the
 * individual order row says. The rider's job at a tab stop is to deliver it.
 */
async function riderMaySettle(
  orderId: string,
  customerId: string,
  status: PaymentStatus,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (isTabOrder(status)) return { ok: false, error: TAB_ORDER_ERROR };
  const terms = await tabTermsForCustomers([customerId]);
  if (terms.has(customerId)) {
    console.warn(
      `riderMaySettle: refused ${orderId} — customer ${customerId} is on a ` +
        `${terms.get(customerId)} tab but the order reads '${status}'. ` +
        `Their payment_term record is likely stale; see scripts/audit-payment-terms.mjs.`,
    );
    return { ok: false, error: TAB_ORDER_ERROR };
  }
  return { ok: true };
}

/**
 * Which hand-off orders — pickup, partner — this rider may take on besides
 * their own deliveries. Empty for most riders.
 */
async function riderHandoffMethods(riderId: string): Promise<DeliveryMethod[]> {
  const access = (await riderAccessMap([riderId])).get(riderId);
  const methods: DeliveryMethod[] = [];
  if (access?.can_pickup) methods.push("pickup");
  if (access?.can_partner) methods.push("home_partner");
  return methods;
}

/**
 * A pickup or partner order nobody has taken yet becomes this rider's the
 * moment they act on it, if they are allowed that kind of order.
 *
 * Only rider_id is written. delivery_method stays, so the order keeps its
 * Pickup/Partner column on the delivery board; rider_id is what settlement
 * attributes cash by, so the money lands against the rider who took it.
 * rider_override stops auto-assignment from moving it to someone else. The
 * `rider_id is null` guard means two riders racing for one order cannot both
 * claim it — the loser then fails the usual "reassigned" check.
 */
async function claimHandoffOrder(riderId: string, orderId: string): Promise<void> {
  const methods = await riderHandoffMethods(riderId);
  if (methods.length === 0) return;
  const { error } = await supabaseAdmin()
    .from("orders")
    .update({ rider_id: riderId, rider_override: true })
    .eq("id", orderId)
    .is("rider_id", null)
    .in("delivery_method", methods);
  if (error) console.warn("claimHandoffOrder failed:", error.message);
}

const STOP_COLS = `id, order_no, meal_date, meal_type, menu_id, created_at, vpa,
       delivery_address, pincode, delivery_note,
       total, subtotal, delivery_fee, payment_status, payment_term_snapshot,
       delivery_status, delivery_payment_mode, delivery_method,
       customer:customers(id, name, phone),
       menu:menus(title),
       items:order_items(label, quantity, unit_price)`;

/**
 * Today's stops for a rider. Includes stops in any state so rider can see the
 * full day — plus, for a rider allowed them, the day's pickup and partner
 * orders no rider has taken yet.
 */
export async function listRiderStops(
  riderId: string,
  meal_date: string,
): Promise<RiderStop[]> {
  const sb = supabaseAdmin();
  const methods = await riderHandoffMethods(riderId);
  const [own, open] = await Promise.all([
    sb
      .from("orders")
      .select(STOP_COLS)
      .eq("rider_id", riderId)
      .eq("meal_date", meal_date)
      // Festival orders have their own list (listRiderFestivalStops); keeping
      // them out here stops them mingling with lunch/dinner stops, totals and bills.
      .neq("meal_type", "festival")
      .order("pincode", { ascending: true })
      .order("created_at", { ascending: true }),
    methods.length === 0
      ? Promise.resolve({ data: [], error: null })
      : sb
          .from("orders")
          .select(STOP_COLS)
          .is("rider_id", null)
          .eq("meal_date", meal_date)
          .neq("meal_type", "festival")
          .in("delivery_method", methods)
          .neq("delivery_status", "canceled")
          .order("created_at", { ascending: true }),
  ]);
  // A failed query used to read as "no orders" for the rider with nothing in the
  // logs. Log it so an outage or a bad column is visible instead of looking empty.
  if (own.error) console.error("[rider] listRiderStops failed:", own.error.message);
  if (open.error) console.error("[rider] open hand-off orders failed:", open.error.message);
  if (own.error || !own.data) return [];
  const data = [...own.data, ...((open.error ? [] : open.data) ?? [])];
  return enrichStops(riderId, data);
}

/**
 * Every festival-campaign order assigned to this rider, on any date, delivered
 * ones included so the list shows progress like the day view does. The rider screen is per-day; a festival run is
 * collected into one list so it is not lost between days.
 */
export async function listRiderFestivalStops(riderId: string): Promise<RiderStop[]> {
  const { data, error } = await supabaseAdmin()
    .from("orders")
    .select(STOP_COLS)
    .eq("rider_id", riderId)
    .eq("meal_type", "festival")
    .neq("delivery_status", "canceled")
    .order("meal_date", { ascending: true })
    .order("pincode", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) console.error("[rider] listRiderFestivalStops failed:", error.message);
  if (error || !data) return [];
  return enrichStops(riderId, data);
}

async function enrichStops(riderId: string, data: unknown[]): Promise<RiderStop[]> {
  const sb = supabaseAdmin();
  // Flatten the menu join to a plain title — callers group by menu_id and only
  // ever want the campaign's name, not the row.
  const orders = ((data as unknown) as (RiderStop & {
    menu?: { title: string } | null;
  })[]).map((o) => ({ ...o, menu_title: o.menu?.title ?? null }));

  // Fetch payments for these orders so we can show how much has already been collected.
  const orderIds = orders.map((o) => o.id);
  if (orderIds.length === 0) return [];
  const { data: pays } = await sb
    .from("payments")
    .select("order_id, amount, recorded_by, method")
    .in("order_id", orderIds);
  const paidByOrder = new Map<string, number>();
  const riderCollected = new Set<string>();
  const riderMethod = new Map<string, "cash" | "upi">();
  for (const p of ((pays as {
    order_id: string | null;
    amount: number;
    recorded_by: string | null;
    method: "cash" | "upi" | null;
  }[] | null) ?? [])) {
    if (!p.order_id) continue;
    paidByOrder.set(p.order_id, (paidByOrder.get(p.order_id) ?? 0) + Number(p.amount));
    if (p.recorded_by === riderId) {
      riderCollected.add(p.order_id);
      // Cash wins when a stop somehow carries both — it is the one that decides
      // whether the rider is holding money the day-close has to account for.
      if (p.method === "cash" || !riderMethod.has(p.order_id)) {
        if (p.method) riderMethod.set(p.order_id, p.method);
      }
    }
  }

  // Ask the customer, not the order row, whether this is a tab stop — see
  // tabTermsForCustomers. One query for the whole round.
  const tabTerms = await tabTermsForCustomers(
    orders.map((o) => o.customer?.id).filter((id): id is string => !!id),
  );

  return orders.map((o) => ({
    ...o,
    collected_so_far: paidByOrder.get(o.id) ?? 0,
    collected_by_rider: riderCollected.has(o.id),
    collected_method: riderMethod.get(o.id) ?? null,
    tab_term: (o.customer?.id ? tabTerms.get(o.customer.id) : null) ?? null,
  }));
}

export type RiderDayTotals = {
  total_stops: number;
  delivered: number;
  pending: number;
  cash_to_collect: number;
  cash_collected_today: number;
  cash_to_handover: number; // unreconciled cash recorded by this rider
};

export async function riderDayTotals(
  riderId: string,
  meal_date: string,
): Promise<RiderDayTotals> {
  const stops = await listRiderStops(riderId, meal_date);
  const totals: RiderDayTotals = {
    total_stops: stops.length,
    delivered: 0,
    pending: 0,
    cash_to_collect: 0,
    cash_collected_today: 0,
    cash_to_handover: 0,
  };
  for (const s of stops) {
    if (s.delivery_status === "delivered") totals.delivered += 1;
    else if (s.delivery_status !== "canceled") totals.pending += 1;
    /**
     * Cash the rider is expected to bring back. COD only.
     *
     * 'weekly' used to be counted here, which told the rider to collect at a tab
     * stop the pay sheet then refused to settle — the figure and the buttons
     * disagreed, and the figure is the one riders act on. Tab customers are
     * excluded outright, including those whose order rows read 'pending' because
     * their stored arrangement is stale.
     */
    if (s.payment_status === "cod" && !s.tab_term) {
      const outstanding = Math.max(0, Number(s.total) - Number(s.collected_so_far));
      totals.cash_to_collect += outstanding;
    }
  }

  // Cash collected & unreconciled by this rider, any date (handover is global)
  const sb = supabaseAdmin();
  const { data: pays } = await sb
    .from("payments")
    .select("amount, recorded_at, reconciled")
    .eq("recorded_by", riderId)
    .eq("method", "cash");
  const todayStart = `${meal_date}T00:00:00`;
  const todayEnd = `${meal_date}T23:59:59.999`;
  for (const p of ((pays as {
    amount: number;
    recorded_at: string;
    reconciled: boolean;
  }[] | null) ?? [])) {
    if (p.recorded_at >= todayStart && p.recorded_at <= todayEnd) {
      totals.cash_collected_today += Number(p.amount);
    }
    if (!p.reconciled) {
      totals.cash_to_handover += Number(p.amount);
    }
  }
  return totals;
}

/**
 * Mark delivered. This is the ONLY write the deliver action makes, and it
 * touches exactly one column.
 *
 * Delivery and payment are independent. There used to be a second, settle-at-
 * door path (`riderDeliverWithPayment`) that recorded money from a mode the
 * rider picked; it has been removed. Money is recorded afterwards, and only for
 * per-order customers, through the pay sheet (/collected, /upi-paid).
 */
export async function riderMarkDelivered(
  riderId: string,
  orderId: string,
): Promise<{ ok: boolean; error?: string }> {
  const sb = supabaseAdmin();
  await claimHandoffOrder(riderId, orderId);
  const { error } = await sb
    .from("orders")
    .update({ delivery_status: "delivered" })
    .eq("id", orderId)
    .eq("rider_id", riderId);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function riderUndeliver(
  riderId: string,
  orderId: string,
): Promise<{ ok: boolean; error?: string }> {
  const sb = supabaseAdmin();
  await claimHandoffOrder(riderId, orderId);
  const { error } = await sb
    .from("orders")
    .update({ delivery_status: "out", delivery_payment_mode: null })
    .eq("id", orderId)
    .eq("rider_id", riderId);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function riderRecordCash(input: {
  riderId: string;
  orderId: string;
  amount: number;
}): Promise<{ ok: boolean; error?: string }> {
  const sb = supabaseAdmin();
  await claimHandoffOrder(input.riderId, input.orderId);
  // Sanity check: order must belong to this rider
  const { data: order, error: lookupErr } = await sb
    .from("orders")
    .select("id, customer_id, rider_id, payment_status")
    .eq("id", input.orderId)
    .maybeSingle();
  if (lookupErr) {
    console.error("riderRecordCash lookup failed:", lookupErr);
    return { ok: false, error: `Lookup failed: ${lookupErr.message}` };
  }
  if (!order) return { ok: false, error: "Order not found." };
  const o = order as {
    customer_id: string;
    rider_id: string | null;
    payment_status: PaymentStatus;
  };
  if (o.rider_id !== input.riderId) {
    console.warn(
      `riderRecordCash: rider mismatch. order=${input.orderId} db_rider=${o.rider_id} request_rider=${input.riderId}`,
    );
    return {
      ok: false,
      error: "This stop was reassigned to a different rider. Refresh and try again.",
    };
  }
  // A weekly/monthly customer belongs on a tab. Recording cash here would both
  // invent a payment and knock the order off the bill it belongs on.
  const may = await riderMaySettle(input.orderId, o.customer_id, o.payment_status);
  if (!may.ok) return { ok: false, error: may.error };
  const { error } = await sb.from("payments").insert({
    customer_id: o.customer_id,
    order_id: input.orderId,
    amount: input.amount,
    method: "cash",
    recorded_by: input.riderId,
    reconciled: false,
  });
  if (error) {
    console.error("riderRecordCash insert failed:", {
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
      orderId: input.orderId,
      riderId: input.riderId,
      amount: input.amount,
    });
    return { ok: false, error: `Could not record payment: ${error.message}` };
  }
  // Mirror the rider's collection on the order row so the admin's Payment
  // dropdown shifts from Pending → Received without manual intervention.
  // Only bump from the per-order pending states; never overwrite 'paid' (UPI
  // prepaid), 'received' (already there), 'handover' (settled) — or a
  // 'weekly'/'monthly' tab order, which a rider must never settle.
  const { error: bumpErr } = await sb
    .from("orders")
    .update({ payment_status: "received" })
    .eq("id", input.orderId)
    .in("payment_status", RIDER_SETTLEABLE);
  if (bumpErr) {
    console.warn("riderRecordCash payment_status bump failed:", bumpErr.message);
  }
  return { ok: true };
}

/**
 * Rider confirms the customer paid by UPI at the door (money went to a Food X
 * VPA, not the rider — so it does NOT touch cash-in-hand).
 *
 * Lands on 'received', NOT 'paid'. A rider reporting a payment is a claim, not a
 * verification: nobody has yet checked the VPA statement, and the rider has no
 * proof photo to offer. 'paid' is the state a manager puts an order into once
 * they have confirmed the money actually arrived — see `verifyRiderUpiPayments`.
 * This mirrors the cash path, which has always stopped at 'received' and waited
 * for a second pair of eyes at handover.
 *
 * The UPI payment row is still written, and still `reconciled: true` — the money
 * is real and belongs in revenue immediately, and because it is `method: 'upi'`
 * it never counts toward the rider's cash-in-hand or their day-close total.
 */
export async function riderMarkUpiPaid(input: {
  riderId: string;
  orderId: string;
}): Promise<{ ok: boolean; error?: string }> {
  const sb = supabaseAdmin();
  await claimHandoffOrder(input.riderId, input.orderId);
  const { data: order } = await sb
    .from("orders")
    .select("id, customer_id, rider_id, total, payment_status")
    .eq("id", input.orderId)
    .maybeSingle();
  if (!order) return { ok: false, error: "Order not found." };
  const o = order as {
    customer_id: string;
    rider_id: string | null;
    total: number;
    payment_status: PaymentStatus;
  };
  if (o.rider_id !== input.riderId) {
    return { ok: false, error: "This stop was reassigned. Refresh and try again." };
  }
  if (o.payment_status === "paid" || o.payment_status === "received" || o.payment_status === "handover") {
    return { ok: true }; // idempotent — already settled
  }
  // Tab customers are billed weekly/monthly and settled by admin, never at the door.
  const may = await riderMaySettle(input.orderId, o.customer_id, o.payment_status);
  if (!may.ok) return { ok: false, error: may.error };
  const { error: payErr } = await sb.from("payments").insert({
    customer_id: o.customer_id,
    order_id: input.orderId,
    amount: Number(o.total),
    method: "upi",
    recorded_by: input.riderId,
    reconciled: true,
  });
  if (payErr) return { ok: false, error: `Could not record payment: ${payErr.message}` };
  const { error } = await sb
    .from("orders")
    .update({ payment_status: "received" })
    .eq("id", input.orderId)
    .in("payment_status", RIDER_SETTLEABLE);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function riderHandoverCash(
  riderId: string,
  amount: number,
): Promise<{ ok: boolean; reconciled: number; error?: string }> {
  const sb = supabaseAdmin();
  // Fetch unreconciled cash payments this rider recorded
  const { data: pays, error: fetchErr } = await sb
    .from("payments")
    .select("id, amount, order_id")
    .eq("recorded_by", riderId)
    .eq("method", "cash")
    .eq("reconciled", false);
  if (fetchErr) return { ok: false, reconciled: 0, error: fetchErr.message };
  const rows =
    (pays as { id: string; amount: number; order_id: string | null }[] | null) ?? [];
  const sum = rows.reduce((s, r) => s + Number(r.amount), 0);
  if (Math.abs(sum - amount) > 0.01) {
    return {
      ok: false,
      reconciled: 0,
      error: `Amount mismatch — unreconciled cash is ₹${sum}, you entered ₹${amount}. Fix the number or record missing payments first.`,
    };
  }
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return { ok: true, reconciled: 0 };
  const { error } = await sb
    .from("payments")
    .update({ reconciled: true })
    .in("id", ids);
  if (error) return { ok: false, reconciled: 0, error: error.message };
  // Bump affected orders from 'received' → 'handover' so the admin's Payment
  // dropdown auto-settles. Guarded by .eq('payment_status','received') to
  // avoid clobbering orders the admin already moved to 'paid' manually.
  const orderIds = [...new Set(rows.map((r) => r.order_id).filter((x): x is string => !!x))];
  if (orderIds.length > 0) {
    const { error: bumpErr } = await sb
      .from("orders")
      .update({ payment_status: "handover" })
      .in("id", orderIds)
      .eq("payment_status", "received");
    if (bumpErr) {
      console.warn("riderHandoverCash payment_status bump failed:", bumpErr.message);
    }
  }
  return { ok: true, reconciled: rows.length };
}
