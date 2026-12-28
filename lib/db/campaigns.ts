import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "../supabase/server";
import { warnOnce } from "../warnOnce";
import { todayInTz } from "./riders";
import type { CutoffOverride, MealType, MenuStatus, PaymentStatus, PaymentTerm } from "./types";

/**
 * Shared "is this campaign live right now?" predicate. Used by /admin (today
 * dashboard), /admin/orders (campaign roster), /admin/kitchen and
 * /admin/delivery so the views always agree on which campaigns are live.
 *
 * A campaign stays live for its WHOLE service day and rolls off the next day —
 * driven by meal_date, NOT the cutoff time. A dinner for the 18th stays live
 * all of the 18th (even after its 7pm cutoff, while it's still being cooked /
 * delivered) and only moves to Pending payment / History on the 19th.
 *
 * The cutoff is a separate concern: isPastCutoff (used by createOrder) stops
 * NEW orders once the time passes; it must not make a campaign that's still in
 * service today disappear from the live view.
 */
export function isLiveCampaign(c: { meal_date: string }, now: Date = new Date()): boolean {
  return c.meal_date >= todayInTz(now);
}

/**
 * The menu columns alone — no order/payment aggregation. Field names mirror
 * {@link CampaignSummary} (`menu_id`, not `id`) so the tab-strip callers read
 * identically whether they got a slot or a full summary.
 */
export type CampaignSlot = Omit<MenuRow, "id"> & { menu_id: string };

/**
 * Live campaigns for the tab strips on /admin and /admin/kitchen.
 *
 * Those pages show a row of selectable meal slots and nothing else from this
 * data — no gross, no outstanding, no counts. They used to call
 * `listCampaigns({days:60})`, which pages 60 days of orders with `order_items`
 * and `payments` embedded and runs the full financial aggregation, then read six
 * plain `menus` columns off the result and discarded the rest. Measured at
 * 8,224 rows and ~4.3s on the Today page alone.
 *
 * Both callers only ever keep `meal_date >= today` (that IS `isLiveCampaign`),
 * so the date filter moves into SQL too.
 */
export async function listLiveCampaignSlots(): Promise<CampaignSlot[]> {
  try {
    const { data, error } = await supabaseAdmin()
      .from("menus")
      .select("menu_id:id, slug, title, meal_type, meal_date, cutoff_time, cutoff_override, status")
      .gte("meal_date", todayInTz())
      .order("meal_date", { ascending: true })
      .order("cutoff_time", { ascending: true });
    if (error) throw error;
    return (data as CampaignSlot[] | null) ?? [];
  } catch (err) {
    console.warn("listLiveCampaignSlots skipped:", (err as Error).message);
    return [];
  }
}

export type CampaignSummary = {
  menu_id: string;
  /** Public share slug — used for `/l/<slug>` links. */
  slug: string;
  title: string;
  meal_type: MealType;
  meal_date: string;
  cutoff_time: string;
  cutoff_override: CutoffOverride;
  status: MenuStatus;
  // Counts
  order_count: number;
  delivered_count: number;
  out_count: number;
  queued_count: number;
  canceled_count: number;
  assigned_count: number;
  // Money — by payment_status bucket
  gross: number;
  paid_amount: number;
  pending_upi_amount: number; // payment_status=pending
  cod_amount: number; // payment_status=cod
  weekly_amount: number; // payment_status=weekly
  monthly_amount: number; // payment_status=monthly
  // Outstanding (term × not-yet-collected) per method
  cod_outstanding: number;
  weekly_outstanding: number;
  monthly_outstanding: number;
  // Pay later — set by rider when customer asks to pay tomorrow / later
  promised_amount: number;
  // Cash physically with rider — orders.collected_amount where order isn't reconciled yet
  cash_with_rider: number;
  // Kitchen
  total_portions: number;
  // Cash from payments table
  cash_collected: number;
  cash_to_handover: number;
  // Derived: every non-canceled order is fully paid AND no outstanding
  is_settled: boolean;
};

type MenuRow = {
  id: string;
  slug: string;
  title: string;
  meal_type: MealType;
  meal_date: string;
  cutoff_time: string;
  cutoff_override: CutoffOverride;
  status: MenuStatus;
};

type OrderRow = {
  id: string;
  menu_id: string;
  total: number;
  payment_status: PaymentStatus;
  payment_term_snapshot: PaymentTerm;
  delivery_status: "queued" | "out" | "delivered" | "canceled";
  rider_id: string | null;
  collected_amount: number | null;
  promised_amount: number | null;
};

const ORDERS_SELECT =
  "id, menu_id, total, payment_status, payment_term_snapshot, delivery_status, rider_id, collected_amount, promised_amount";

// Same columns plus embedded children, so one paginated query returns orders
// with their items + payments — no separate .in(orderIds) fetch that would
// break / get capped once a campaign window holds >1000 orders.
const ORDERS_WITH_CHILDREN_SELECT =
  `${ORDERS_SELECT}, order_items(quantity), payments(amount, method, reconciled)`;

type OrderItemRow = { order_id: string; quantity: number };
type PaymentRow = {
  order_id: string;
  amount: number;
  method: "upi" | "cash";
  reconciled: boolean;
};

/**
 * Fetch EVERY order matching the meal_date filter (with items + payments
 * embedded), paginating past PostgREST's 1000-row default cap. Returns flat
 * arrays ready for aggregateCampaigns. Without this, a window holding >1000
 * orders silently dropped the tail and every campaign undercounted.
 */
async function fetchOrdersForAggregation(
  sb: SupabaseClient,
  mealDate: { op: "gte" | "eq"; value: string },
): Promise<{ orders: OrderRow[]; items: OrderItemRow[]; payments: PaymentRow[] }> {
  const PAGE = 1000;
  const orders: OrderRow[] = [];
  const items: OrderItemRow[] = [];
  const payments: PaymentRow[] = [];

  for (let from = 0; ; from += PAGE) {
    const base = sb.from("orders").select(ORDERS_WITH_CHILDREN_SELECT);
    const filtered =
      mealDate.op === "gte"
        ? base.gte("meal_date", mealDate.value)
        : base.eq("meal_date", mealDate.value);
    // `.order("id")` is required, not cosmetic: paging with .range() over an
    // UNORDERED query lets the engine return rows in any order per request, so
    // pages silently overlap and drop rows. Only reached when 0031 is absent.
    const { data, error } = await filtered
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as Array<
      OrderRow & { order_items: Array<{ quantity: number }>; payments: Omit<PaymentRow, "order_id">[] }
    >;
    for (const r of rows) {
      orders.push({
        id: r.id,
        menu_id: r.menu_id,
        total: r.total,
        payment_status: r.payment_status,
        payment_term_snapshot: r.payment_term_snapshot,
        delivery_status: r.delivery_status,
        rider_id: r.rider_id,
        collected_amount: r.collected_amount,
        promised_amount: r.promised_amount,
      });
      for (const it of r.order_items ?? []) {
        items.push({ order_id: r.id, quantity: it.quantity });
      }
      for (const p of r.payments ?? []) {
        payments.push({ order_id: r.id, amount: p.amount, method: p.method, reconciled: p.reconciled });
      }
    }
    if (rows.length < PAGE) break;
  }
  return { orders, items, payments };
}

function emptySummary(m: MenuRow): CampaignSummary {
  return {
    menu_id: m.id,
    slug: m.slug,
    title: m.title,
    meal_type: m.meal_type,
    meal_date: m.meal_date,
    cutoff_time: m.cutoff_time,
    cutoff_override: m.cutoff_override,
    status: m.status,
    order_count: 0,
    delivered_count: 0,
    out_count: 0,
    queued_count: 0,
    canceled_count: 0,
    assigned_count: 0,
    gross: 0,
    paid_amount: 0,
    pending_upi_amount: 0,
    cod_amount: 0,
    weekly_amount: 0,
    monthly_amount: 0,
    cod_outstanding: 0,
    weekly_outstanding: 0,
    monthly_outstanding: 0,
    promised_amount: 0,
    cash_with_rider: 0,
    total_portions: 0,
    cash_collected: 0,
    cash_to_handover: 0,
    is_settled: false,
  };
}

/**
 * Shared aggregator. Given menus + their orders + items + payments,
 * returns a CampaignSummary[] one row per menu.
 */
/** Exported for the parity test that pins the `campaign_summaries` SQL to this
 *  implementation — see lib/db/campaigns.parity.test.ts. */
export function aggregateCampaigns(
  menus: MenuRow[],
  orders: OrderRow[],
  items: Array<{ order_id: string; quantity: number }>,
  payments: Array<{ order_id: string; amount: number; method: "upi" | "cash"; reconciled: boolean }>,
): CampaignSummary[] {
  if (menus.length === 0) return [];

  const portionsByOrder = new Map<string, number>();
  for (const it of items) {
    portionsByOrder.set(it.order_id, (portionsByOrder.get(it.order_id) ?? 0) + Number(it.quantity));
  }
  const cashByOrder = new Map<string, number>();
  const unreconciledCashByOrder = new Map<string, number>();
  for (const p of payments) {
    if (p.method !== "cash") continue;
    cashByOrder.set(p.order_id, (cashByOrder.get(p.order_id) ?? 0) + Number(p.amount));
    if (!p.reconciled) {
      unreconciledCashByOrder.set(
        p.order_id,
        (unreconciledCashByOrder.get(p.order_id) ?? 0) + Number(p.amount),
      );
    }
  }

  const acc = new Map<string, CampaignSummary>();
  // unsettled-orders counter per campaign so we can derive is_settled at the end
  const unsettledByMenu = new Map<string, number>();
  for (const m of menus) {
    acc.set(m.id, emptySummary(m));
    unsettledByMenu.set(m.id, 0);
  }

  for (const o of orders) {
    const c = acc.get(o.menu_id);
    if (!c) continue;
    c.order_count += 1;
    const total = Number(o.total);
    c.gross += total;

    if (o.delivery_status === "delivered") c.delivered_count += 1;
    else if (o.delivery_status === "out") c.out_count += 1;
    else if (o.delivery_status === "queued") c.queued_count += 1;
    else if (o.delivery_status === "canceled") c.canceled_count += 1;
    if (o.rider_id) c.assigned_count += 1;

    // received / handover are post-paid cash-flow states — both count as paid revenue.
    if (
      o.payment_status === "paid" ||
      o.payment_status === "received" ||
      o.payment_status === "handover"
    )
      c.paid_amount += total;
    else if (o.payment_status === "pending") c.pending_upi_amount += total;
    else if (o.payment_status === "cod") c.cod_amount += total;
    else if (o.payment_status === "weekly") c.weekly_amount += total;
    else if (o.payment_status === "monthly") c.monthly_amount += total;

    const cashPaid = cashByOrder.get(o.id) ?? 0;
    c.cash_collected += cashPaid;
    c.cash_to_handover += unreconciledCashByOrder.get(o.id) ?? 0;

    if (o.delivery_status !== "canceled") {
      if (o.payment_term_snapshot === "cod") {
        c.cod_outstanding += Math.max(0, total - cashPaid);
      }
      if (o.payment_term_snapshot === "weekly") {
        c.weekly_outstanding += Math.max(0, total - cashPaid);
      }
      if (o.payment_term_snapshot === "monthly") {
        c.monthly_outstanding += Math.max(0, total - cashPaid);
      }
    }

    if (o.promised_amount != null && o.delivery_status !== "canceled") {
      c.promised_amount += Number(o.promised_amount);
    }
    if (
      o.collected_amount != null &&
      o.payment_status !== "paid" &&
      o.delivery_status !== "canceled"
    ) {
      c.cash_with_rider += Number(o.collected_amount);
    }

    // 'paid' / 'handover' = settled. 'received' = cash with rider, still pending handover.
    const isSettledPayment =
      o.payment_status === "paid" || o.payment_status === "handover";
    if (o.delivery_status !== "canceled" && !isSettledPayment) {
      unsettledByMenu.set(o.menu_id, (unsettledByMenu.get(o.menu_id) ?? 0) + 1);
    }

    c.total_portions += portionsByOrder.get(o.id) ?? 0;
  }

  for (const c of acc.values()) {
    c.is_settled =
      c.order_count > 0 &&
      (unsettledByMenu.get(c.menu_id) ?? 0) === 0 &&
      c.cod_outstanding === 0 &&
      c.weekly_outstanding === 0 &&
      c.monthly_outstanding === 0 &&
      c.promised_amount === 0;
  }

  return [...acc.values()];
}

/**
 * Ask Postgres to aggregate the campaigns (migration 0031) instead of paging
 * every order into Node and summing there.
 *
 * Returns null — not an error — when the function isn't present, so a deploy
 * that lands before the hand-applied migration falls back to the JS path rather
 * than showing an empty roster. Same tolerance as the 0027 `cash_handovers`
 * read. Once 0031 is applied everywhere the fallback stops being exercised.
 *
 * PostgREST reports a missing function as PGRST202 (schema-cache miss); a 404
 * covers older versions.
 */
async function campaignSummariesViaRpc(
  from: string,
  to: string | null,
): Promise<CampaignSummary[] | null> {
  const { data, error } = await supabaseAdmin().rpc("campaign_summaries", {
    from_date: from,
    thru_date: to,
  });
  if (error) {
    const missing = error.code === "PGRST202" || /not find the function/i.test(error.message);
    if (missing) {
      warnOnce(
        "0031",
        "campaign_summaries() missing — falling back to in-app aggregation (has 0031 been applied?)",
      );
      return null;
    }
    throw error;
  }
  // numeric comes back as string over PostgREST; the UI does arithmetic on these.
  return ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
    ...(r as unknown as CampaignSummary),
    gross: Number(r.gross),
    paid_amount: Number(r.paid_amount),
    pending_upi_amount: Number(r.pending_upi_amount),
    cod_amount: Number(r.cod_amount),
    weekly_amount: Number(r.weekly_amount),
    monthly_amount: Number(r.monthly_amount),
    cod_outstanding: Number(r.cod_outstanding),
    weekly_outstanding: Number(r.weekly_outstanding),
    monthly_outstanding: Number(r.monthly_outstanding),
    promised_amount: Number(r.promised_amount),
    cash_with_rider: Number(r.cash_with_rider),
    cash_collected: Number(r.cash_collected),
    cash_to_handover: Number(r.cash_to_handover),
    order_count: Number(r.order_count),
    delivered_count: Number(r.delivered_count),
    out_count: Number(r.out_count),
    queued_count: Number(r.queued_count),
    canceled_count: Number(r.canceled_count),
    assigned_count: Number(r.assigned_count),
    total_portions: Number(r.total_portions),
  }));
}

/** The pre-0031 path: page every order into memory and sum it here. */
async function campaignSummariesInApp(
  mealDate: { op: "gte" | "eq"; value: string },
  order: "asc" | "desc",
): Promise<CampaignSummary[]> {
  const sb = supabaseAdmin();
  let q = sb
    .from("menus")
    .select("id, slug, title, meal_type, meal_date, cutoff_time, cutoff_override, status");
  q = mealDate.op === "eq" ? q.eq("meal_date", mealDate.value) : q.gte("meal_date", mealDate.value);
  const menusRes = await q
    .order("meal_date", { ascending: order === "asc" })
    .order("cutoff_time", { ascending: true });

  const menus = (menusRes.data ?? []) as MenuRow[];
  if (menus.length === 0) return [];

  const { orders, items, payments } = await fetchOrdersForAggregation(sb, mealDate);
  return aggregateCampaigns(menus, orders, items, payments);
}

/**
 * Aggregate per-campaign stats for a single date. Backwards-compatible with
 * existing callers in /admin pages.
 */
export async function listCampaignsForDate(date: string): Promise<CampaignSummary[]> {
  try {
    const viaRpc = await campaignSummariesViaRpc(date, date);
    if (viaRpc) {
      return [...viaRpc].sort((a, b) => a.cutoff_time.localeCompare(b.cutoff_time));
    }
    return await campaignSummariesInApp({ op: "eq", value: date }, "asc");
  } catch (err) {
    console.warn("listCampaignsForDate skipped:", (err as Error).message);
    return [];
  }
}

/**
 * Aggregate per-campaign stats across many dates. Used by the /admin/orders
 * roster which now shows two tabs (Live & pending vs History) without a
 * date filter.
 *
 * - opts.settled === false → only campaigns where any order is unsettled.
 *   No upper date limit (typically 5–15 rows).
 * - opts.settled === true  → only fully settled campaigns, last `opts.days`
 *   (default 60).
 * - opts.settled undefined → return everything within `opts.days` (default 60).
 */
export async function listCampaigns(opts?: {
  settled?: boolean;
  days?: number;
}): Promise<CampaignSummary[]> {
  try {
    const days = opts?.days ?? 60;
    // Lower bound for menus/orders queries — only relevant when filtering to
    // settled campaigns or limiting history depth. For unsettled, we still
    // apply the bound (settled-but-old campaigns aren't of interest either,
    // and unbounded queries can drag at scale).
    const today = todayInTz();
    const lowerBound = shiftIsoDate(today, -days);

    // One aggregated row per campaign from Postgres (~30 rows), instead of
    // paging 8,000+ orders with their items and payments into memory. Measured
    // 16.2s → see migration 0031.
    const summaries =
      (await campaignSummariesViaRpc(lowerBound, null)) ??
      (await campaignSummariesInApp({ op: "gte", value: lowerBound }, "desc"));

    // Sort newest first so both tabs show the most recent campaigns at the top.
    summaries.sort((a, b) => b.meal_date.localeCompare(a.meal_date));

    if (opts?.settled === false) {
      return summaries.filter((s) => !s.is_settled);
    }
    if (opts?.settled === true) {
      return summaries.filter((s) => s.is_settled);
    }
    return summaries;
  } catch (err) {
    console.warn("listCampaigns skipped:", (err as Error).message);
    return [];
  }
}

function shiftIsoDate(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}
