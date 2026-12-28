/**
 * Read model for the admin Payments page.
 *
 * The page is one filtered set seen many ways — overview card, status tabs,
 * customer rows, campaign cards, the customer sheet and the export all read the
 * SAME order list. So this returns orders once, enriched with everything those
 * surfaces need, and the aggregation happens in the client where the filters
 * live. That is what keeps the overview equal to the sum of its rows.
 *
 * Campaign belongs to the ORDER, not the customer: a customer can order across
 * campaigns, and the weekly/monthly views exist to show exactly that.
 */
import { supabaseAdmin } from "../supabase/server";
import { warnOnce } from "../warnOnce";
import { listAdminOrders } from "./ops";
import type { PaymentStatus } from "./types";

export type PayMode = "UPI" | "Cash";
export type CustomerType = "Weekly" | "Monthly" | "Per order";

export type PaymentOrder = {
  id: string;
  order_no: string | null;
  meal_date: string;
  slot: string;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  customer_type: CustomerType;
  campaign: string;
  items: string;
  amount: number;
  /** How the money is meant to arrive (or did). */
  mode: PayMode;
  /** Null while unpaid; the method once settled. */
  paid_method: PayMode | null;
  rider_id: string | null;
  rider_name: string | null;
  /** Money actually recorded against this order, split by method. Driver cash
   *  figures sum THESE so this page agrees with the delivery manager. */
  cash_paid: number;
  upi_paid: number;
};

export type HandoverRow = {
  id: string;
  rider_id: string;
  meal_date: string;
  amount: number;
  reason: string | null;
  note: string | null;
  received_at: string;
  /** Null until an admin confirms the receipt (migration 0038). */
  confirmed_at: string | null;
  confirmed_by: string | null;
  /** How the money came back. Null on receipts predating migration 0039. */
  method: "cash" | "upi" | null;
};

export type PaymentsView = {
  from: string;
  to: string;
  orders: PaymentOrder[];
  campaigns: string[];
  handovers: HandoverRow[];
};

/**
 * Billing arrangement, read from the ORDER's own `payment_term_snapshot`.
 *
 * Deliberately not from `customers.payment_term`: that profile field is not
 * maintained (2,629 rows say "prepaid", one says "weekly", none say "monthly"),
 * while the per-order snapshot correctly records 51 weekly and 151 monthly
 * orders. An order also outlives a change to the customer's arrangement, which
 * is what a payment history should show.
 */
function termToType(term: string | null): CustomerType {
  if (term === "weekly") return "Weekly";
  if (term === "monthly") return "Monthly";
  return "Per order";
}

/**
 * `payment_status` is the source of truth for settlement:
 *   paid / received / handover  -> money is in
 *   pending / cod / weekly / monthly -> still owed
 */
function paidMethodOf(status: PaymentStatus, recordedMethod: PayMode | null): PayMode | null {
  if (status === "paid") return recordedMethod ?? "UPI";
  if (status === "received" || status === "handover") return recordedMethod ?? "Cash";
  return null;
}

/** What the order was *meant* to be paid by, used for the mode chip and filter. */
function modeOf(status: PaymentStatus, term: string): PayMode {
  if (status === "cod" || status === "received" || status === "handover") return "Cash";
  if (term === "cod") return "Cash";
  return "UPI";
}

/** Everything the Payments page renders, for ONE page of customers. */
export type PaymentsPage = {
  from: string;
  to: string;
  /** Orders belonging to the customers on this page only. */
  orders: PaymentOrder[];
  customers: PaymentCustomerRow[];
  /** Customers matching the filters, across every page. */
  customerTotal: number;
  summary: {
    revenue: number;
    collected: number;
    customerCount: number;
    driverCash: number;
    driverUpi: number;
    driverHanded: number;
    driverDue: number;
  };
  counts: { all: number; paid: number; unpaid: number };
  typeCounts: { All: number; Weekly: number; Monthly: number };
  campaigns: string[];
  drivers: { id: string; cash: number; upi: number; handed: number; pending: number }[];
  handovers: HandoverRow[];
};

export type PaymentCustomerRow = {
  id: string;
  name: string;
  phone: string;
  total: number;
  unpaid: number;
  unpaid_count: number;
  order_count: number;
  is_subscription: boolean;
  campaign: string;
};

export type PaymentsFilters = {
  q?: string;
  mode?: "All" | PayMode;
  campaign?: string;
  ctype?: string;
  tab?: "all" | "paid" | "unpaid";
  limit?: number;
  offset?: number;
};

const num = (v: unknown) => Number(v ?? 0);

/** Shared shape between the paged read and the per-customer read below. */
function toPaymentOrder(o: Record<string, unknown>): PaymentOrder {
  return {
    id: String(o.id),
    order_no: (o.order_no as string) ?? null,
    meal_date: String(o.meal_date),
    slot: String(o.slot ?? ""),
    customer_id: String(o.customer_id),
    customer_name: (o.customer_name as string) ?? "—",
    customer_phone: (o.customer_phone as string) ?? "",
    customer_type: o.customer_type as CustomerType,
    campaign: (o.campaign as string) ?? "—",
    items: (o.items as string) ?? "",
    amount: num(o.amount),
    mode: o.mode as PayMode,
    paid_method: (o.paid_method as PayMode | null) ?? null,
    rider_id: (o.rider_id as string) ?? null,
    rider_name: (o.rider_name as string) ?? null,
    cash_paid: num(o.cash_paid),
    upi_paid: num(o.upi_paid),
  };
}

/**
 * One customer's orders in a range, optionally narrowed to a single campaign
 * (migration 0035).
 *
 * The Payments page loads orders for the 50 customers on the current page,
 * while the campaign cards list every customer in the window — 644 of them
 * against 50. Opening any of the other 594 gave a sheet with nothing in it,
 * because their orders had never been fetched. This is that fetch.
 *
 * Returns null when the function is absent so the caller can fall back to
 * whatever the page already holds, exactly as the other 0035 readers do.
 */
export async function listPaymentsCustomerOrders(
  customerId: string,
  range: { from: string; to: string },
  filters: PaymentsFilters & { campaign?: string } = {},
): Promise<PaymentOrder[] | null> {
  const { data, error } = await supabaseAdmin().rpc("payments_customer_orders", {
    cust_id: customerId,
    from_date: range.from,
    thru_date: range.to,
    q: filters.q ?? "",
    mode_f: filters.mode ?? "All",
    campaign_f: filters.campaign ?? "All",
    ctype_f: filters.ctype ?? "All",
    tab_f: filters.tab ?? "all",
  });
  if (error) {
    if (error.code === "PGRST202" || /not find the function/i.test(error.message)) {
      warnOnce("0035", "payments_customer_orders() missing (has 0035 been applied?)");
      return null;
    }
    throw error;
  }
  return ((data ?? []) as Record<string, unknown>[]).map(toPaymentOrder);
}

/**
 * One page of the Payments screen, aggregated by Postgres (migration 0035).
 *
 * The tiles and counts describe the WHOLE filtered scope while the rows are just
 * this page — which is the entire point, and also the thing most likely to break
 * silently. `scripts/verify-payments-parity.mjs` pins both against the previous
 * client-side aggregation.
 *
 * Returns null when 0035 is absent so the caller can fall back rather than
 * render an empty page mid-deploy.
 */
export async function listPaymentsPage(
  range: { from: string; to: string },
  filters: PaymentsFilters = {},
): Promise<PaymentsPage | null> {
  const { data, error } = await supabaseAdmin().rpc("payments_page", {
    from_date: range.from,
    thru_date: range.to,
    q: filters.q ?? "",
    mode_f: filters.mode ?? "All",
    campaign_f: filters.campaign ?? "All",
    ctype_f: filters.ctype ?? "All",
    tab_f: filters.tab ?? "all",
    page_limit: filters.limit ?? 50,
    page_offset: filters.offset ?? 0,
  });
  if (error) {
    const missing = error.code === "PGRST202" || /not find the function/i.test(error.message);
    if (!missing) throw error;
    warnOnce("0035", "payments_page() missing — falling back to in-app aggregation (has 0035 been applied?)");
    return null;
  }

  const d = data as Record<string, any>;
  const handovers = await listHandoversInRange(range.from, range.to);
  return {
    from: range.from,
    to: range.to,
    orders: ((d.orders ?? []) as Record<string, unknown>[]).map((o) => ({
      id: String(o.id),
      order_no: (o.order_no as string) ?? null,
      meal_date: String(o.meal_date),
      slot: String(o.slot ?? ""),
      customer_id: String(o.customer_id),
      customer_name: (o.customer_name as string) ?? "—",
      customer_phone: (o.customer_phone as string) ?? "",
      customer_type: o.customer_type as CustomerType,
      campaign: (o.campaign as string) ?? "—",
      items: (o.items as string) ?? "",
      amount: num(o.amount),
      mode: o.mode as PayMode,
      paid_method: (o.paid_method as PayMode | null) ?? null,
      rider_id: (o.rider_id as string) ?? null,
      rider_name: (o.rider_name as string) ?? null,
      cash_paid: num(o.cash_paid),
      upi_paid: num(o.upi_paid),
    })),
    customers: ((d.customers ?? []) as Record<string, unknown>[]).map((c) => ({
      id: String(c.id),
      name: (c.name as string) ?? "—",
      phone: (c.phone as string) ?? "",
      total: num(c.total),
      unpaid: num(c.unpaid),
      unpaid_count: num(c.unpaid_count),
      order_count: num(c.order_count),
      is_subscription: Boolean(c.is_subscription),
      campaign: (c.campaign as string) ?? "—",
    })),
    customerTotal: num(d.customerTotal),
    summary: {
      revenue: num(d.summary?.revenue),
      collected: num(d.summary?.collected),
      customerCount: num(d.summary?.customerCount),
      driverCash: num(d.summary?.driverCash),
      driverUpi: num(d.summary?.driverUpi),
      driverHanded: num(d.summary?.driverHanded),
      driverDue: num(d.summary?.driverDue),
    },
    counts: {
      all: num(d.counts?.all),
      paid: num(d.counts?.paid),
      unpaid: num(d.counts?.unpaid),
    },
    typeCounts: {
      All: num(d.typeCounts?.All),
      Weekly: num(d.typeCounts?.Weekly),
      Monthly: num(d.typeCounts?.Monthly),
    },
    campaigns: ((d.campaigns ?? []) as string[]).filter(Boolean).sort(),
    drivers: ((d.drivers ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      cash: num(r.cash),
      upi: num(r.upi),
      handed: num(r.handed),
      pending: num(r.pending),
    })),
    handovers,
  };
}

export type CampaignCard = {
  name: string;
  total: number;
  due: number;
  order_count: number;
  customer_count: number;
  customers: { id: string; name: string; count: number; total: number; due: number }[];
};

export type DriverRow = {
  id: string;
  name: string;
  phone: string;
  cash: number;
  upi: number;
  handed: number;
  pending: number;
  orders: PaymentOrder[];
};

/**
 * The "By campaign" lens (migration 0036). Fetched only when that toggle is on.
 *
 * It cannot reuse the customer page's orders: those cover 50 customers, and
 * grouping them by campaign would report totals for a slice of the data while
 * looking entirely plausible.
 */
export async function listPaymentsCampaignCards(
  range: { from: string; to: string },
  filters: PaymentsFilters = {},
): Promise<CampaignCard[] | null> {
  const { data, error } = await supabaseAdmin().rpc("payments_campaign_cards", {
    from_date: range.from,
    thru_date: range.to,
    q: filters.q ?? "",
    mode_f: filters.mode ?? "All",
    campaign_f: filters.campaign ?? "All",
    ctype_f: filters.ctype ?? "All",
    tab_f: filters.tab ?? "all",
  });
  if (error) {
    if (error.code === "PGRST202" || /not find the function/i.test(error.message)) {
      warnOnce("0036", "payments_campaign_cards() missing (has 0036 been applied?)");
      return null;
    }
    throw error;
  }
  return ((data ?? []) as Record<string, any>[]).map((c) => ({
    name: String(c.name),
    total: num(c.total),
    due: num(c.due),
    order_count: num(c.order_count),
    customer_count: num(c.customer_count),
    customers: ((c.customers ?? []) as Record<string, unknown>[]).map((x) => ({
      id: String(x.id),
      name: (x.name as string) ?? "—",
      count: num(x.count),
      total: num(x.total),
      due: num(x.due),
    })),
  }));
}

/**
 * The Drivers lens (migration 0036). Fetched only when that tab is open.
 *
 * Deliberately ignores the paid/unpaid tab: that narrows which customers you
 * are looking at, it does not change what cash a rider is holding.
 */
export async function listPaymentsDriverRows(
  range: { from: string; to: string },
  filters: PaymentsFilters = {},
): Promise<DriverRow[] | null> {
  const { data, error } = await supabaseAdmin().rpc("payments_driver_rows", {
    from_date: range.from,
    thru_date: range.to,
    q: filters.q ?? "",
    mode_f: filters.mode ?? "All",
    campaign_f: filters.campaign ?? "All",
    ctype_f: filters.ctype ?? "All",
  });
  if (error) {
    if (error.code === "PGRST202" || /not find the function/i.test(error.message)) {
      warnOnce("0036", "payments_driver_rows() missing (has 0036 been applied?)");
      return null;
    }
    throw error;
  }
  return ((data ?? []) as Record<string, any>[]).map((d) => ({
    id: String(d.id),
    name: (d.name as string) ?? "Unknown",
    phone: (d.phone as string) ?? "",
    cash: num(d.cash),
    upi: num(d.upi),
    handed: num(d.handed),
    pending: num(d.pending),
    orders: ((d.orders ?? []) as Record<string, unknown>[]).map((o) => ({
      id: String(o.id),
      order_no: (o.order_no as string) ?? null,
      meal_date: String(o.meal_date),
      slot: String(o.slot ?? ""),
      customer_id: String(o.customer_id),
      customer_name: (o.customer_name as string) ?? "—",
      customer_phone: (o.customer_phone as string) ?? "",
      customer_type: o.customer_type as CustomerType,
      campaign: (o.campaign as string) ?? "—",
      items: (o.items as string) ?? "",
      amount: num(o.amount),
      mode: o.mode as PayMode,
      paid_method: (o.paid_method as PayMode | null) ?? null,
      rider_id: (o.rider_id as string) ?? null,
      rider_name: null,
      cash_paid: num(o.cash_paid),
      upi_paid: num(o.upi_paid),
    })),
  }));
}

export async function listPaymentsView(range: {
  from: string;
  to: string;
}): Promise<PaymentsView> {
  // Slim projection: this page never reads addresses, screenshots, cancel
  // reasons or per-item pricing, and skipping them halves the transfer.
  const orders = await listAdminOrders(
    { meal_date_from: range.from, meal_date_to: range.to },
    { projection: "payments" },
  );
  const live = orders.filter((o) => o.delivery_status !== "canceled");
  if (live.length === 0) {
    return { from: range.from, to: range.to, orders: [], campaigns: [], handovers: [] };
  }

  const sb = supabaseAdmin();
  const menuIds = [...new Set(live.map((o) => o.menu_id).filter(Boolean))];

  const [{ data: menuRows }, payments, handovers] = await Promise.all([
    menuIds.length
      ? sb.from("menus").select("id, title").in("id", menuIds)
      : Promise.resolve({ data: [] }),
    listPaymentSums(live.map((o) => o.id)),
    listHandoversInRange(range.from, range.to),
  ]);

  const menuTitle = new Map(
    ((menuRows as { id: string; title: string }[] | null) ?? []).map((m) => [m.id, m.title]),
  );

  const out: PaymentOrder[] = live.map((o) => {
    const term = o.payment_term_snapshot;
    return {
      id: o.id,
      order_no: o.order_no,
      meal_date: o.meal_date,
      slot: o.meal_type.charAt(0).toUpperCase() + o.meal_type.slice(1),
      customer_id: o.customer_id,
      customer_name: o.customer.name ?? "—",
      customer_phone: o.customer.phone,
      customer_type: termToType(term),
      campaign: menuTitle.get(o.menu_id) ?? "—",
      items: o.items.map((it) => `${it.quantity}× ${it.label}`).join(", "),
      amount: Number(o.total),
      mode: modeOf(o.payment_status, term),
      paid_method: paidMethodOf(o.payment_status, payments.get(o.id)?.method ?? null),
      rider_id: o.rider_id,
      rider_name: o.rider?.name ?? null,
      cash_paid: payments.get(o.id)?.cash ?? 0,
      upi_paid: payments.get(o.id)?.upi ?? 0,
    };
  });

  return {
    from: range.from,
    to: range.to,
    orders: out,
    campaigns: [...new Set(out.map((o) => o.campaign))].sort(),
    handovers,
  };
}

/**
 * The method actually recorded per order. `payment_status` says whether money
 * came in but not how, so a COD order settled by UPI would otherwise show the
 * wrong chip on the receipt.
 */
async function listPaymentSums(
  orderIds: string[],
): Promise<Map<string, { method: PayMode; cash: number; upi: number }>> {
  if (orderIds.length === 0) return new Map();

  // Ask Postgres to sum them (migration 0033). An RPC posts its arguments in the
  // body, so the uuid[] can hold thousands of ids — which is exactly the limit
  // that forced the whole-table scan below.
  try {
    const { data, error } = await supabaseAdmin().rpc("payment_sums_for_orders", {
      order_ids: orderIds,
    });
    if (!error && data) {
      const rows = data as { order_id: string; cash: number; upi: number; last_method: "cash" | "upi" }[];
      return new Map(
        rows.map((r) => [
          r.order_id,
          {
            method: (r.last_method === "cash" ? "Cash" : "UPI") as PayMode,
            cash: Number(r.cash),
            upi: Number(r.upi),
          },
        ]),
      );
    }
    if (error) {
      const missing = error.code === "PGRST202" || /not find the function/i.test(error.message);
      if (!missing) throw error;
      warnOnce(
        "0033",
        "payment_sums_for_orders() missing — falling back to a full payments scan (has 0033 been applied?)",
      );
    }
  } catch (err) {
    console.warn("payment_sums_for_orders rpc:", (err as Error).message);
  }

  return await listPaymentSumsInApp(orderIds);
}

/** The pre-0033 path: page the ENTIRE payments table and match in memory. */
async function listPaymentSumsInApp(
  orderIds: string[],
): Promise<Map<string, { method: PayMode; cash: number; upi: number }>> {
  const out = new Map<string, { method: PayMode; cash: number; upi: number }>();
  const sb = supabaseAdmin();
  const PAGE = 1000;
  // Match in memory rather than `.in(order_id, [...])`: that list is thousands
  // of UUIDs on a month view and builds a URL the API rejects.
  const wanted = new Set(orderIds);
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb
      .from("payments")
      .select("order_id, method, amount, recorded_at")
      // recorded_at alone is not unique; without the id tiebreak this paging can
      // skip or repeat payments, which would corrupt the per-order sums. Fallback
      // path only — 0033 replaces this scan entirely.
      .order("recorded_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) {
      console.warn("listPaymentMethods:", error.message);
      break;
    }
    const rows =
      ((data as { order_id: string | null; method: "cash" | "upi"; amount: number }[] | null) ?? []);
    for (const p of rows) {
      if (!p.order_id || !wanted.has(p.order_id)) continue;
      const cur = out.get(p.order_id) ?? { method: "UPI" as PayMode, cash: 0, upi: 0 };
      const amt = Number(p.amount);
      if (p.method === "cash") {
        cur.cash += amt;
        cur.method = "Cash";
      } else {
        cur.upi += amt;
        cur.method = "UPI";
      }
      out.set(p.order_id, cur);
    }
    if (rows.length < PAGE) break;
  }
  return out;
}

/** Tolerates the table being absent so the page renders before 0027 is applied. */
async function listHandoversInRange(from: string, to: string): Promise<HandoverRow[]> {
  const base = "id, rider_id, meal_date, amount, reason, note, received_at";
  const run = (cols: string) =>
    supabaseAdmin()
      .from("cash_handovers")
      .select(cols)
      .gte("meal_date", from)
      .lte("meal_date", to);
  try {
    const { data, error } = await run(`${base}, confirmed_at, confirmed_by, method`);
    if (!error) return ((data as unknown) as HandoverRow[] | null) ?? [];
    // Same tolerance as every other migration-gated read here: without 0038 the
    // page shows nothing as confirmed rather than failing to render.
    if (error.code === "42703" || /confirmed_at/.test(error.message)) {
      warnOnce(
        "0038",
        "cash_handovers.confirmed_at missing — nothing will show as confirmed (has 0038 been applied?)",
      );
      const legacy = await run(base);
      if (legacy.error) return [];
      return (
        ((legacy.data as unknown) as Omit<
          HandoverRow,
          "confirmed_at" | "confirmed_by" | "method"
        >[]) ?? []
      ).map((h) => ({ ...h, confirmed_at: null, confirmed_by: null, method: null }));
    }
    warnOnce("0027", "cash_handovers read failed (has 0027 been applied?):", error.message);
    return [];
  } catch {
    return [];
  }
}

/**
 * Unpaid total per day for a month, for the day-strip subtitles and the month
 * header. Derived from the same rules as the list above.
 */
export function duesByDate(orders: PaymentOrder[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const o of orders) {
    if (o.paid_method) continue;
    out[o.meal_date] = Math.round(((out[o.meal_date] ?? 0) + o.amount) * 100) / 100;
  }
  return out;
}
