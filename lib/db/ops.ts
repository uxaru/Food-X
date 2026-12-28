import { supabaseAdmin } from "../supabase/server";
import { chunkedIn } from "./chunkedIn";
import { warnOnce } from "../warnOnce";
import type {
  CancelReason,
  DeliveryMethod,
  DeliveryPaymentMode,
  DeliveryStatus,
  MealType,
  OrderSource,
  PaymentStatus,
} from "./types";

/**
 * Fetch every row across PostgREST's 1000-row page cap. `makeQuery(lo, hi)`
 * must return a query already filtered + `.range(lo, hi)`-applied. Without this,
 * any unbounded select silently returns only the first 1000 rows — which made
 * revenue / sales totals undercount once a range held more than 1000 orders.
 */
async function fetchAllPaged<T>(
  makeQuery: (lo: number, hi: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const PAGE = 1000;
  const out: T[] = [];
  for (let lo = 0; ; lo += PAGE) {
    const { data, error } = await makeQuery(lo, lo + PAGE - 1);
    if (error) throw error;
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

/**
 * Sum payments per order id. Chunks the id list (a `.in(...)` with thousands of
 * UUIDs blows past URL limits) and pages each chunk past the 1000-row cap, so an
 * all-time outstanding fetch never silently drops rows.
 */
async function paidByOrderMap(
  sb: ReturnType<typeof supabaseAdmin>,
  orderIds: string[],
): Promise<Map<string, number>> {
  const paid = new Map<string, number>();
  const CHUNK = 200;
  for (let i = 0; i < orderIds.length; i += CHUNK) {
    const ids = orderIds.slice(i, i + CHUNK);
    const rows = await fetchAllPaged<{ order_id: string | null; amount: number }>((lo, hi) =>
      sb.from("payments").select("order_id, amount").in("order_id", ids).range(lo, hi),
    );
    for (const p of rows) {
      if (p.order_id) paid.set(p.order_id, (paid.get(p.order_id) ?? 0) + Number(p.amount));
    }
  }
  return paid;
}

/** Order line-items grouped by order id — chunked + paged like {@link paidByOrderMap}. */
async function itemsByOrderMap(
  sb: ReturnType<typeof supabaseAdmin>,
  orderIds: string[],
): Promise<Map<string, { label: string; quantity: number }[]>> {
  const byOrder = new Map<string, { label: string; quantity: number }[]>();
  const CHUNK = 200;
  for (let i = 0; i < orderIds.length; i += CHUNK) {
    const ids = orderIds.slice(i, i + CHUNK);
    const rows = await fetchAllPaged<{ order_id: string; label: string; quantity: number }>((lo, hi) =>
      sb.from("order_items").select("order_id, label, quantity").in("order_id", ids).range(lo, hi),
    );
    for (const it of rows) {
      const list = byOrder.get(it.order_id) ?? [];
      list.push({ label: it.label, quantity: Number(it.quantity) });
      byOrder.set(it.order_id, list);
    }
  }
  return byOrder;
}

export type OrderRow = {
  id: string;
  /** Human-readable order number, e.g. "FX26001". Null only for legacy rows. */
  order_no: string | null;
  customer_id: string;
  menu_id: string;
  meal_date: string;
  meal_type: MealType;
  delivery_address: string;
  pincode: string | null;
  subtotal: number;
  delivery_fee: number;
  total: number;
  payment_status: PaymentStatus;
  payment_term_snapshot: "cod" | "weekly" | "prepaid" | "monthly";
  rider_id: string | null;
  rider_override: boolean;
  delivery_status: DeliveryStatus;
  delivery_method: DeliveryMethod;
  cancel_reason: CancelReason | null;
  canceled_at: string | null;
  collected_amount: number | null;
  promised_amount: number | null;
  promise_date: string | null;
  delivery_note: string | null;
  upi_utr: string | null;
  upi_screenshot_path: string | null;
  vpa: string | null;
  source: OrderSource;
  created_at: string;
  /**
   * How money recorded against this order came in, when any has. Not selected
   * from `orders` — it is stitched on from the `payments` rows by callers that
   * need it (see paymentMethodsByOrderId), so it is absent on the rest.
   */
  collected_method?: "cash" | "upi" | null;
  customer: { id: string; name: string | null; phone: string };
  rider: { id: string; name: string; phone: string } | null;
  items: {
    dish_id: string | null;
    combo_id: string | null;
    label: string;
    quantity: number;
    unit_price: number;
  }[];
};

export type OrdersFilter = {
  meal_date?: string;
  /** Inclusive range filters on orders.meal_date. Used by /admin/payments. */
  meal_date_from?: string;
  meal_date_to?: string;
  meal_type?: MealType | "all";
  menu_id?: string | "all";
  delivery_status?: DeliveryStatus | "all";
  delivery_method?: DeliveryMethod | "all";
  payment_status?: PaymentStatus | "all";
  rider_id?: string | "all" | "unassigned";
  search?: string;
};

/**
 * Columns the Payments page actually consumes.
 *
 * The full projection below carries 28 order columns plus dish_id / combo_id /
 * unit_price on every line item. `PaymentOrder` maps roughly half of them and
 * never touches delivery_address, pincode, screenshots, cancel reasons or the
 * per-item pricing. Measured over 1,000 orders that dead weight is 1,332kB vs
 * 649kB — 51% of the transfer, on the page that fetches ~4,000 of them.
 */
const PAYMENTS_ORDER_SELECT = `id, order_no, customer_id, menu_id, meal_date, meal_type,
  total, payment_status, payment_term_snapshot, rider_id, delivery_status, created_at,
  customer:customers(id, name, phone),
  rider:riders(id, name, phone),
  items:order_items(label, quantity)`;

const FULL_ORDER_SELECT = `id, order_no, customer_id, menu_id, meal_date, meal_type, delivery_address, pincode,
         subtotal, delivery_fee, total, payment_status, payment_term_snapshot,
         rider_id, rider_override, delivery_status, delivery_method,
         cancel_reason, canceled_at, collected_amount, promised_amount,
         promise_date, delivery_note, upi_utr, upi_screenshot_path, vpa, source, created_at,
         customer:customers(id, name, phone),
         rider:riders(id, name, phone),
         items:order_items(dish_id, combo_id, label, quantity, unit_price)`;

export async function listAdminOrders(
  filter: OrdersFilter = {},
  /** Narrow the projection when the caller only needs the payments fields. */
  opts?: { projection?: "full" | "payments" },
): Promise<OrderRow[]> {
  // KEYSET pagination, not OFFSET. Two reasons, both measured:
  //
  //  1. Cost. `.range(lo, hi)` becomes `OFFSET lo`, so Postgres materialises and
  //     discards `lo` rows before returning any. Measured on THIS query shape the
  //     penalty is modest — offset pages ran ~200-380ms each versus ~60-200ms for
  //     keyset, about 2x less database work over a full sweep (2014ms -> 1023ms).
  //     (The dramatic superlinear climb, 345 -> 1294ms across four pages, belongs
  //     to the campaign-aggregation query with EMBEDDED children, where OFFSET
  //     also re-runs the lateral joins for every skipped row. That one is gone —
  //     migration 0031 replaced it outright.)
  //
  //  2. Correctness. The old ordering was `created_at desc` alone, which is not
  //     unique. When equal timestamps straddle a page boundary — routine for
  //     bulk-created orders — the engine may order the tied rows differently
  //     between two requests, silently skipping or duplicating them. Adding `id`
  //     makes the sort total, so each row is returned exactly once.
  const buildPage = (cursor: { created_at: string; id: string } | null) => {
    let q = supabaseAdmin()
      .from("orders")
      .select(opts?.projection === "payments" ? PAYMENTS_ORDER_SELECT : FULL_ORDER_SELECT)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });

    if (filter.meal_date) q = q.eq("meal_date", filter.meal_date);
    if (filter.meal_date_from) q = q.gte("meal_date", filter.meal_date_from);
    if (filter.meal_date_to) q = q.lte("meal_date", filter.meal_date_to);
    if (filter.meal_type && filter.meal_type !== "all") q = q.eq("meal_type", filter.meal_type);
    if (filter.menu_id && filter.menu_id !== "all") q = q.eq("menu_id", filter.menu_id);
    if (filter.delivery_status && filter.delivery_status !== "all")
      q = q.eq("delivery_status", filter.delivery_status);
    if (filter.delivery_method && filter.delivery_method !== "all")
      q = q.eq("delivery_method", filter.delivery_method);
    if (filter.payment_status && filter.payment_status !== "all")
      q = q.eq("payment_status", filter.payment_status);
    if (filter.rider_id === "unassigned") q = q.is("rider_id", null);
    else if (filter.rider_id && filter.rider_id !== "all") q = q.eq("rider_id", filter.rider_id);

    // Seek past everything already returned: created_at < c, OR the same
    // timestamp with a smaller id. Values are quoted because an ISO timestamp
    // contains `+` and `:`, which are meaningful in PostgREST's filter grammar.
    if (cursor) {
      q = q.or(
        `created_at.lt."${cursor.created_at}",` +
          `and(created_at.eq."${cursor.created_at}",id.lt."${cursor.id}")`,
      );
    }
    return q.limit(PAGE);
  };

  const PAGE = 1000;
  try {
    const out: OrderRow[] = [];
    let cursor: { created_at: string; id: string } | null = null;
    for (;;) {
      const { data, error } = await buildPage(cursor);
      if (error) {
        console.error("listAdminOrders", error);
        return out;
      }
      const rows = ((data as unknown) as OrderRow[]) ?? [];
      out.push(...rows);
      if (rows.length < PAGE) break;
      const last = rows[rows.length - 1];
      cursor = { created_at: last.created_at, id: last.id };
    }
    return out;
  } catch (err) {
    console.warn("listAdminOrders skipped:", (err as Error).message);
    return [];
  }
}

/** One customer's share of a single kitchen item — what the packing team packs. */
export type KitchenItemCustomer = {
  name: string | null;
  phone: string;
  quantity: number;
  /** Order number when this customer has the item on a single order; null if
   *  it spans more than one of their orders (rare). */
  orderNo: string | null;
};

export type KitchenRow = {
  label: string;
  icon: string | null;
  category: string | null;
  quantity: number;
  /** Per-customer breakdown for packing, busiest first. */
  customers: KitchenItemCustomer[];
};

export async function kitchenTotalsForMeal(
  meal_date: string,
  meal_type?: MealType,
  menu_id?: string,
): Promise<KitchenRow[]> {
  try {
    const sb = supabaseAdmin();
    let q = sb
      .from("order_items")
      .select(
        "label, quantity, dish:dishes(icon, category), order:orders!inner(order_no, meal_date, meal_type, menu_id, delivery_status, customer:customers!inner(name, phone))",
      );
    q = q.eq("order.meal_date", meal_date);
    if (meal_type) q = q.eq("order.meal_type", meal_type);
    if (menu_id) q = q.eq("order.menu_id", menu_id);
    // Exclude canceled orders
    q = q.neq("order.delivery_status", "canceled");

    const { data, error } = await q;
    if (error || !data) return [];
    const rows = (data as unknown) as Array<{
      label: string;
      quantity: number;
      dish: { icon: string | null; category: string } | { icon: string | null; category: string }[] | null;
      order:
        | {
            order_no: string | null;
            customer: { name: string | null; phone: string } | { name: string | null; phone: string }[] | null;
          }
        | {
            order_no: string | null;
            customer: { name: string | null; phone: string } | { name: string | null; phone: string }[] | null;
          }[]
        | null;
    }>;
    const agg = new Map<string, KitchenRow>();
    // label -> phone -> accumulating customer entry (+ which orders it spans).
    const byCustomer = new Map<
      string,
      Map<string, KitchenItemCustomer & { _orderNos: Set<string> }>
    >();
    for (const row of rows) {
      const dish = Array.isArray(row.dish) ? row.dish[0] ?? null : row.dish;
      const order = Array.isArray(row.order) ? row.order[0] ?? null : row.order;
      const customer = order
        ? Array.isArray(order.customer)
          ? order.customer[0] ?? null
          : order.customer
        : null;
      const key = row.label;

      const existing = agg.get(key);
      if (existing) {
        existing.quantity += row.quantity;
      } else {
        agg.set(key, {
          label: key,
          icon: dish?.icon ?? null,
          category: dish?.category ?? null,
          quantity: row.quantity,
          customers: [],
        });
      }

      if (customer) {
        let perPhone = byCustomer.get(key);
        if (!perPhone) {
          perPhone = new Map();
          byCustomer.set(key, perPhone);
        }
        const entry = perPhone.get(customer.phone);
        if (entry) {
          entry.quantity += row.quantity;
          if (order?.order_no) entry._orderNos.add(order.order_no);
        } else {
          perPhone.set(customer.phone, {
            name: customer.name,
            phone: customer.phone,
            quantity: row.quantity,
            orderNo: order?.order_no ?? null,
            _orderNos: new Set(order?.order_no ? [order.order_no] : []),
          });
        }
      }
    }

    for (const [label, perPhone] of byCustomer) {
      const target = agg.get(label);
      if (!target) continue;
      target.customers = [...perPhone.values()]
        .map(({ _orderNos, ...c }) => ({
          ...c,
          // Single order → keep its number; multiple → ambiguous, drop it.
          orderNo: _orderNos.size === 1 ? [..._orderNos][0] : null,
        }))
        .sort((a, b) => b.quantity - a.quantity || (a.name ?? "").localeCompare(b.name ?? ""));
    }

    // Dish names A–Z: the kitchen reads this as a checklist and finds a dish by
    // name. Numeric so "Idli podi 100g" sorts before "Idli podi 250g".
    return [...agg.values()].sort((a, b) =>
      a.label.localeCompare(b.label, "en", { sensitivity: "base", numeric: true }),
    );
  } catch {
    return [];
  }
}

/**
 * Sum of `payments.amount` per order for a set of order ids. Used by the
 * admin campaign drill-in to surface what the rider has already collected
 * (cash) — admin marks `payment_status='paid'` after handover reconciliation,
 * but the kitchen manager wants the live in-flight number too.
 */
export async function paymentsByOrderId(
  orderIds: string[],
): Promise<Record<string, number>> {
  if (orderIds.length === 0) return {};
  try {
    const data = await chunkedIn<{ order_id: string | null; amount: number }>(
      orderIds,
      (batch) =>
        supabaseAdmin().from("payments").select("order_id, amount").in("order_id", batch),
      "paymentsByOrderId",
    );
    const totals: Record<string, number> = {};
    for (const row of data) {
      if (!row.order_id) continue;
      totals[row.order_id] = (totals[row.order_id] ?? 0) + Number(row.amount);
    }
    return totals;
  } catch {
    return {};
  }
}

/**
 * How the money on each order actually arrived — cash or UPI.
 *
 * `payment_status` cannot answer this. A door collection lands on 'received'
 * whether the customer paid cash or scanned the QR, because a rider reporting a
 * payment is a claim awaiting a manager's check either way. Anything reading
 * 'received' as shorthand for "cash at the door" therefore mislabels every door
 * UPI collection — migration 0042 fixed exactly that in the Payments page SQL,
 * and this is the same rule for callers that work off `OrderRow`.
 *
 * The rule matches 0042's: UPI only when UPI money came in and no cash did.
 */
export async function paymentMethodsByOrderId(
  orderIds: string[],
): Promise<Record<string, "cash" | "upi">> {
  if (orderIds.length === 0) return {};
  try {
    const data = await chunkedIn<{ order_id: string | null; amount: number; method: string }>(
      orderIds,
      (batch) =>
        supabaseAdmin().from("payments").select("order_id, amount, method").in("order_id", batch),
      "paymentMethodsByOrderId",
    );
    const sums: Record<string, { cash: number; upi: number }> = {};
    for (const row of data) {
      if (!row.order_id) continue;
      const bucket = (sums[row.order_id] ??= { cash: 0, upi: 0 });
      if (row.method === "upi") bucket.upi += Number(row.amount);
      else if (row.method === "cash") bucket.cash += Number(row.amount);
    }
    const out: Record<string, "cash" | "upi"> = {};
    for (const [orderId, { cash, upi }] of Object.entries(sums)) {
      out[orderId] = cash === 0 && upi > 0 ? "upi" : "cash";
    }
    return out;
  } catch {
    return {};
  }
}

export type MenuOption = {
  id: string;
  meal_date: string;
  meal_type: MealType;
  title: string;
  status: "draft" | "published";
  cutoff_time: string;
  cutoff_override: "auto" | "closed" | "open";
};

export async function listOrderMenus(date?: string): Promise<MenuOption[]> {
  try {
    let q = supabaseAdmin()
      .from("menus")
      .select("id, meal_date, meal_type, title, status, cutoff_time, cutoff_override")
      .order("meal_date", { ascending: false })
      .order("cutoff_time", { ascending: true })
      .limit(60);
    if (date) q = q.eq("meal_date", date);
    const { data } = await q;
    return (data as MenuOption[]) ?? [];
  } catch {
    return [];
  }
}

/**
 * Live menus = published menus from today onward (IST). Used by the
 * /admin "Live" dashboard to surface every campaign currently selling
 * or accepting pre-orders, regardless of meal_date.
 */
export async function listLiveMenus(today: string): Promise<MenuOption[]> {
  try {
    const { data } = await supabaseAdmin()
      .from("menus")
      .select("id, meal_date, meal_type, title, status, cutoff_time, cutoff_override")
      .eq("status", "published")
      .gte("meal_date", today)
      .order("meal_date", { ascending: true })
      .order("cutoff_time", { ascending: true })
      .limit(30);
    return (data as MenuOption[]) ?? [];
  } catch {
    return [];
  }
}

export async function getMostRecentOrderMealDate(): Promise<string | null> {
  try {
    const { data } = await supabaseAdmin()
      .from("orders")
      .select("meal_date")
      .order("meal_date", { ascending: false })
      .limit(1);
    return ((data as { meal_date: string }[] | null) ?? [])[0]?.meal_date ?? null;
  } catch {
    return null;
  }
}

export type DateCount = { meal_date: string; count: number };

export type CampaignPaymentRow = {
  menu_id: string;
  title: string;
  meal_type: MealType;
  meal_date: string;
  upi_verified: number;
  cod_collected: number;
  weekly_received: number;
  pending_upi: number;
  outstanding_cod: number;
};

/** Per-campaign × per-method totals for a date range. Used by /admin/payments "By campaign" tab and CSV. */
export async function campaignPaymentBreakdown(
  from: string,
  to: string = from,
): Promise<CampaignPaymentRow[]> {
  try {
    const sb = supabaseAdmin();
    const [menusRes, ordersRes] = await Promise.all([
      sb
        .from("menus")
        .select("id, title, meal_type, meal_date")
        .gte("meal_date", from)
        .lte("meal_date", to)
        .order("meal_date", { ascending: false })
        .order("meal_type"),
      sb
        .from("orders")
        .select("id, menu_id, total, payment_status, payment_term_snapshot, delivery_status")
        .gte("meal_date", from)
        .lte("meal_date", to),
    ]);
    const menus = (menusRes.data ?? []) as Array<{
      id: string;
      title: string;
      meal_type: MealType;
      meal_date: string;
    }>;
    const orders = (ordersRes.data ?? []) as Array<{
      id: string;
      menu_id: string;
      total: number;
      payment_status: PaymentStatus;
      payment_term_snapshot: "cod" | "weekly" | "prepaid";
      delivery_status: "queued" | "out" | "delivered" | "canceled";
    }>;

    const orderIds = orders.map((o) => o.id);
    const payRows = await chunkedIn<{ order_id: string | null; amount: number; method: string }>(
      orderIds,
      (batch) => sb.from("payments").select("order_id, amount, method").in("order_id", batch),
      "campaignPaymentBreakdown",
    );
    const cashByOrder = new Map<string, number>();
    const upiByOrder = new Map<string, number>();
    for (const p of (payRows ?? []) as Array<{
      order_id: string;
      amount: number;
      method: "cash" | "upi";
    }>) {
      const m = p.method === "cash" ? cashByOrder : upiByOrder;
      m.set(p.order_id, (m.get(p.order_id) ?? 0) + Number(p.amount));
    }

    const acc = new Map<string, CampaignPaymentRow>();
    for (const m of menus) {
      acc.set(m.id, {
        menu_id: m.id,
        title: m.title,
        meal_type: m.meal_type,
        meal_date: m.meal_date,
        upi_verified: 0,
        cod_collected: 0,
        weekly_received: 0,
        pending_upi: 0,
        outstanding_cod: 0,
      });
    }
    for (const o of orders) {
      const row = acc.get(o.menu_id);
      if (!row) continue;
      const total = Number(o.total);
      const cash = cashByOrder.get(o.id) ?? 0;
      if (o.payment_status === "paid") row.upi_verified += total;
      if (o.payment_status === "pending") row.pending_upi += total;
      if (o.payment_term_snapshot === "cod" && o.delivery_status !== "canceled") {
        row.cod_collected += cash;
        row.outstanding_cod += Math.max(0, total - cash);
      }
      if (o.payment_term_snapshot === "weekly" && o.delivery_status !== "canceled") {
        row.weekly_received += cash;
      }
    }
    return [...acc.values()].filter(
      (r) =>
        r.upi_verified > 0 ||
        r.cod_collected > 0 ||
        r.weekly_received > 0 ||
        r.pending_upi > 0 ||
        r.outstanding_cod > 0,
    );
  } catch (err) {
    console.warn("campaignPaymentBreakdown skipped:", (err as Error).message);
    return [];
  }
}

/** Dates with at least one order, most recent first. Used for the empty-state hint. */
export async function listDatesWithOrders(limit = 5): Promise<DateCount[]> {
  try {
    const { data } = await supabaseAdmin()
      .from("orders")
      .select("meal_date")
      .order("meal_date", { ascending: false })
      .limit(1000);
    if (!data) return [];
    const agg = new Map<string, number>();
    for (const r of data as { meal_date: string }[]) {
      agg.set(r.meal_date, (agg.get(r.meal_date) ?? 0) + 1);
    }
    return [...agg.entries()]
      .map(([meal_date, count]) => ({ meal_date, count }))
      .sort((a, b) => b.meal_date.localeCompare(a.meal_date))
      .slice(0, limit);
  } catch {
    return [];
  }
}

export type AdminOrderItemPatch = {
  dish_id?: string | null;
  combo_id?: string | null;
  label: string;
  quantity: number;
  unit_price: number;
};

export async function updateOrderAdmin(
  id: string,
  patch: {
    rider_id?: string | null;
    rider_override?: boolean;
    payment_status?: PaymentStatus;
    /**
     * Actual money method when transitioning to `paid`. Recorded as a payment
     * row so reports classify cash vs UPI correctly (without it, a paid order
     * with no payment row is counted as UPI by default). When omitted on a paid
     * transition, we derive it from the order's term (prepaid→upi, else cash).
     */
    paid_method?: "cash" | "upi";
    /** Admin phone stamped on the payment row created by a paid transition. */
    recorded_by?: string;
    delivery_status?: DeliveryStatus;
    /** Move the order between pickup / in-house / partner fulfilment. */
    delivery_method?: DeliveryMethod;
    cancel_reason?: CancelReason | null;
    /** Override the delivery fee on a billed order. Total auto-recomputes. */
    delivery_fee?: number;
    /** Update where the order goes after billing. */
    delivery_address?: string;
    pincode?: string | null;
    /** Replace-all line items. Subtotal + total auto-recompute. */
    items?: AdminOrderItemPatch[];
  },
) {
  const sb = supabaseAdmin();
  const dbPatch: Record<string, unknown> = {};
  // Pass through the simple scalars admins were already allowed to change.
  for (const k of [
    "rider_id",
    "rider_override",
    "payment_status",
    "delivery_status",
    "delivery_method",
    "cancel_reason",
    "delivery_address",
    "pincode",
  ] as const) {
    if (patch[k] !== undefined) dbPatch[k] = patch[k];
  }
  // A transition to `paid` is NOT a plain status write — it must record a
  // payment row with the real method so cash isn't silently reported as UPI.
  // Handle it after the other field updates land (below), via
  // acknowledgeOrderPayment; don't write payment_status='paid' directly here.
  const markPaid = patch.payment_status === "paid";
  if (markPaid) delete dbPatch.payment_status;
  if (patch.delivery_status === "canceled") {
    dbPatch.canceled_at = new Date().toISOString();
  } else if (patch.delivery_status !== undefined) {
    // Restoring (un-cancelling) — or any move back to an active status — clears
    // the cancellation metadata so the order doesn't carry a stale reason.
    dbPatch.canceled_at = null;
    dbPatch.cancel_reason = null;
  }

  // Items + delivery_fee can both move subtotal/total. Read the existing row
  // once, mutate items if requested, then write back the recomputed totals.
  const needsTotal = patch.items !== undefined || patch.delivery_fee !== undefined;
  if (needsTotal) {
    const { data: row, error: readErr } = await sb
      .from("orders")
      .select("subtotal, delivery_fee")
      .eq("id", id)
      .maybeSingle();
    if (readErr) throw readErr;
    if (!row) throw new Error("Order not found");

    let subtotal = Number((row as { subtotal: number }).subtotal);
    if (patch.items !== undefined) {
      // Replace-all: drop existing items then insert fresh ones in one shot.
      const { error: delErr } = await sb.from("order_items").delete().eq("order_id", id);
      if (delErr) throw delErr;
      if (patch.items.length > 0) {
        const rows = patch.items.map((it) => ({
          order_id: id,
          dish_id: it.dish_id ?? null,
          combo_id: it.combo_id ?? null,
          label: it.label,
          quantity: it.quantity,
          unit_price: it.unit_price,
        }));
        const { error: insErr } = await sb.from("order_items").insert(rows);
        if (insErr) throw insErr;
      }
      subtotal =
        Math.round(
          patch.items.reduce(
            (sum, it) => sum + Number(it.quantity) * Number(it.unit_price),
            0,
          ) * 100,
        ) / 100;
      dbPatch.subtotal = subtotal;
    }

    const deliveryFee =
      patch.delivery_fee ?? Number((row as { delivery_fee: number }).delivery_fee);
    if (patch.delivery_fee !== undefined) dbPatch.delivery_fee = patch.delivery_fee;
    dbPatch.total = Math.round((subtotal + Number(deliveryFee)) * 100) / 100;
  }

  if (Object.keys(dbPatch).length > 0) {
    const { error } = await sb.from("orders").update(dbPatch).eq("id", id);
    if (error) throw error;
  }

  // Now settle the paid transition (after items/fee/total have been written, so
  // the recorded payment reflects the final amount). Records a payment row with
  // the true method; no-ops if the order is already paid/received/handover.
  if (markPaid) {
    const { data: o } = await sb
      .from("orders")
      .select("payment_term_snapshot, payment_status")
      .eq("id", id)
      .maybeSingle();
    const row = o as {
      payment_term_snapshot?: string;
      payment_status?: PaymentStatus;
    } | null;
    /**
     * A door-UPI collection sits at 'received' with its payment already
     * recorded, and `acknowledgeOrderPayment` refuses every settled state — so
     * picking "Paid" on such an order used to do nothing at all, silently. It is
     * a verification, not a new payment, and goes through the same path the
     * delivery manager's Verify button uses.
     */
    if (row?.payment_status === "received") {
      await verifyRiderUpiPayments({ order_ids: [id] });
      return;
    }
    const method =
      patch.paid_method ?? (row?.payment_term_snapshot === "prepaid" ? "upi" : "cash");
    await acknowledgeOrderPayment({
      order_id: id,
      method,
      recorded_by: patch.recorded_by ?? "admin",
    });
  }
}

export async function recordCashPayment(input: {
  customer_id: string;
  order_id: string | null;
  amount: number;
  recorded_by: string;
}) {
  const { error } = await supabaseAdmin().from("payments").insert({
    customer_id: input.customer_id,
    order_id: input.order_id,
    amount: input.amount,
    method: "cash",
    recorded_by: input.recorded_by,
  });
  if (error) throw error;
}

export async function recordUpiPayment(input: {
  customer_id: string;
  order_id: string;
  amount: number;
  upi_utr: string;
  recorded_by: string;
}) {
  const { error } = await supabaseAdmin().from("payments").insert({
    customer_id: input.customer_id,
    order_id: input.order_id,
    amount: input.amount,
    method: "upi",
    upi_utr: input.upi_utr,
    recorded_by: input.recorded_by,
  });
  if (error) throw error;
}

export async function listPendingUpiOrders(): Promise<OrderRow[]> {
  return listAdminOrders({ payment_status: "pending" });
}

/**
 * Current `payment_status` for a set of orders, keyed by id.
 *
 * For guards that must know what an order IS before changing it — a bulk status
 * change cannot tell a tab order from a pay-per-order one without asking.
 */
export async function readOrderPaymentStates(
  orderIds: string[],
): Promise<Map<string, PaymentStatus>> {
  if (orderIds.length === 0) return new Map();
  const rows = await chunkedIn<{ id: string; payment_status: PaymentStatus }>(
    orderIds,
    (batch) => supabaseAdmin().from("orders").select("id, payment_status").in("id", batch),
    "readOrderPaymentStates",
  );
  return new Map(rows.map((r) => [r.id, r.payment_status]));
}

/** Owning customer for a set of orders, keyed by order id. */
export async function customerIdsForOrders(
  orderIds: string[],
): Promise<Map<string, string>> {
  if (orderIds.length === 0) return new Map();
  const rows = await chunkedIn<{ id: string; customer_id: string }>(
    orderIds,
    (batch) => supabaseAdmin().from("orders").select("id, customer_id").in("id", batch),
    "customerIdsForOrders",
  );
  return new Map(rows.map((r) => [r.id, r.customer_id]));
}

/** Why a bulk settlement refused an order. Reported back, never silent. */
export type SettleSkipReason =
  /** Already paid / received / handed over. */
  | "already_settled"
  /** Not delivered yet — the meal has not reached the door. */
  | "not_delivered"
  /** Falls after the cycle being closed; belongs to the tab still running. */
  | "after_cycle";

export type SettleSkip = {
  order_id: string;
  order_no: string | null;
  reason: SettleSkipReason;
  amount: number;
};

/**
 * Settle a specific set of a customer's unpaid orders. For each, inserts a
 * payment row covering the outstanding (total minus existing payments) and
 * flips the order's `payment_status` to 'paid'. Returns what it settled, and
 * what it refused with the reason why.
 *
 * TWO BOUNDS, both enforced here rather than on the screen that calls it.
 *
 * `order_ids` is the exact set the caller intends to settle. This used to select
 * every non-cancelled order for the customer, with no date or id bound at all —
 * so "Mark all paid", which showed the admin a count from the page's 30-day
 * window, silently cleared months of older weekly/monthly bills as well.
 *
 * `through_date` is the last day of the cycle being closed. An id bound alone was
 * not enough: the Payments sheet lists the last 30 days ending TODAY, so closing
 * last week on a Monday put that Monday's order — unpaid, in the window, and
 * belonging to the week still running — into the set the client sent. Narrowing
 * the window can never fix that, because the running cycle is always inside it.
 *
 * And an order that has not been DELIVERED is never settleable in bulk, whatever
 * the caller says. `acknowledgeOrderPayment` already refuses to infer delivery
 * for a future meal; this is the same rule for the bulk path, which had no
 * equivalent and would happily mark a `queued` order paid. Taking money in
 * advance for one order is still possible — that is the per-order Acknowledge
 * button, a deliberate single action.
 *
 * Ids that don't belong to `customer_id` are ignored rather than trusted.
 */
export async function markCustomerOrdersPaid(input: {
  customer_id: string;
  order_ids: string[];
  /** Last day of the cycle being closed, `YYYY-MM-DD`. Nothing after it settles. */
  through_date: string;
  method: "cash" | "upi";
  upi_utr?: string | null;
  recorded_by: string;
}): Promise<{ settled: number; amount: number; skipped: SettleSkip[] }> {
  const sb = supabaseAdmin();
  if (input.order_ids.length === 0) return { settled: 0, amount: 0, skipped: [] };
  const orders = await chunkedIn<{
    id: string;
    order_no: string | null;
    total: number;
    meal_date: string;
    payment_status: PaymentStatus;
    delivery_status: DeliveryStatus;
  }>(
    input.order_ids,
    (batch) =>
      sb
        .from("orders")
        .select(
          "id, order_no, total, meal_date, payment_status, payment_term_snapshot, delivery_status",
        )
        .eq("customer_id", input.customer_id)
        .neq("delivery_status", "canceled")
        .in("id", batch),
    "markCustomerOrdersPaid.orders",
  );
  const candidates = orders ?? [];

  const skipped: SettleSkip[] = [];
  const unpaid: typeof candidates = [];
  for (const o of candidates) {
    const skip = (reason: SettleSkipReason) =>
      skipped.push({
        order_id: o.id,
        order_no: o.order_no,
        reason,
        amount: Number(o.total),
      });
    if (
      o.payment_status === "paid" ||
      o.payment_status === "received" ||
      o.payment_status === "handover"
    ) {
      skip("already_settled");
    } else if (o.meal_date > input.through_date) {
      skip("after_cycle");
    } else if (o.delivery_status !== "delivered") {
      skip("not_delivered");
    } else {
      unpaid.push(o);
    }
  }
  if (unpaid.length === 0) return { settled: 0, amount: 0, skipped };

  // Subtract any partial cash already recorded so we don't double-pay.
  const orderIds = unpaid.map((o) => o.id);
  const pays = await chunkedIn<{ order_id: string | null; amount: number }>(
    orderIds,
    (batch) => sb.from("payments").select("order_id, amount").in("order_id", batch),
    "markCustomerOrdersPaid",
  );
  const paidByOrder = new Map<string, number>();
  for (const p of pays) {
    if (p.order_id)
      paidByOrder.set(p.order_id, (paidByOrder.get(p.order_id) ?? 0) + Number(p.amount));
  }

  let settled = 0;
  let amount = 0;
  for (const o of unpaid) {
    const owe = Math.max(0, Number(o.total) - (paidByOrder.get(o.id) ?? 0));
    if (owe <= 0) {
      // Already covered by payment rows even though the status never caught up.
      // Reported rather than dropped, so the admin can see why the figure they
      // tapped and the figure that moved are not the same.
      skipped.push({
        order_id: o.id,
        order_no: o.order_no,
        reason: "already_settled",
        amount: Number(o.total),
      });
      continue;
    }
    const insertRow: Record<string, unknown> = {
      customer_id: input.customer_id,
      order_id: o.id,
      amount: owe,
      method: input.method,
      recorded_by: input.recorded_by,
    };
    if (input.method === "upi" && input.upi_utr) insertRow.upi_utr = input.upi_utr;
    const { error: payErr } = await sb.from("payments").insert(insertRow);
    if (payErr) {
      console.warn("markCustomerOrdersPaid payment insert failed:", payErr.message);
      continue;
    }
    const { error: updErr } = await sb
      .from("orders")
      .update({ payment_status: "paid" })
      .eq("id", o.id);
    if (updErr) {
      console.warn("markCustomerOrdersPaid status update failed:", updErr.message);
      continue;
    }
    settled += 1;
    amount += owe;
  }
  return { settled, amount, skipped };
}

/**
 * Acknowledge a single order's payment from the Collections accordion.
 * Inserts a payment row for the still-owed balance and flips the order to
 * 'paid'. No-op when the order is already in a settled state. Used by the
 * per-order Acknowledge button so the admin can clear one line item at a
 * time without batching the whole customer.
 */
/**
 * Undo an acknowledged payment: drop the payment rows recorded against the
 * order and put `payment_status` back to what the order's own arrangement says
 * it should be. Without this the Payments page could mark an order paid but
 * never take it back, so a mis-tap was permanent.
 *
 * Rider-collected cash is NOT undone here — that money physically moved, and
 * reversing it would silently change what the rider owes. Those orders are
 * rejected so the admin has to resolve it through the handover flow instead.
 */
export async function revertOrderPayment(input: {
  order_id: string;
}): Promise<{ ok: boolean; error?: string }> {
  const sb = supabaseAdmin();
  const { data: row } = await sb
    .from("orders")
    .select("id, payment_status, payment_term_snapshot")
    .eq("id", input.order_id)
    .maybeSingle();
  if (!row) return { ok: false, error: "Order not found." };
  const order = row as {
    payment_status: PaymentStatus;
    payment_term_snapshot: "cod" | "weekly" | "prepaid" | "monthly";
  };
  if (order.payment_status === "handover") {
    return {
      ok: false,
      error: "This was collected by a rider — settle it through the cash handover instead.",
    };
  }
  /**
   * 'received' now covers both door methods, and only the cash half is
   * irreversible here: those notes physically moved, so undoing the order would
   * silently change what the rider owes. A door UPI collection moved no cash and
   * may simply have been mis-tapped, so it is undoable like any other mistake.
   */
  if (order.payment_status === "received") {
    const { data: pays } = await sb
      .from("payments")
      .select("method")
      .eq("order_id", input.order_id);
    const hasCash = (((pays as unknown) as { method: string }[]) ?? []).some(
      (p) => p.method === "cash",
    );
    if (hasCash) {
      return {
        ok: false,
        error: "This was collected in cash by a rider — settle it through the cash handover instead.",
      };
    }
  }
  if (order.payment_status !== "paid" && order.payment_status !== "received") {
    return { ok: true }; // already unpaid
  }

  const { error: delErr } = await sb.from("payments").delete().eq("order_id", input.order_id);
  if (delErr) return { ok: false, error: delErr.message };

  const back: PaymentStatus =
    order.payment_term_snapshot === "cod"
      ? "cod"
      : order.payment_term_snapshot === "weekly"
        ? "weekly"
        : order.payment_term_snapshot === "monthly"
          ? "monthly"
          : "pending";
  const { error } = await sb
    .from("orders")
    .update({ payment_status: back })
    .eq("id", input.order_id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/**
 * Stamp (or clear) the "bill printed" marker.
 *
 * Cleared in bulk when staff report the roll ran out partway through a run, so
 * the tail re-enters the unprinted queue instead of being lost.
 */
export async function listPrintedOrderIds(mealDate: string): Promise<Set<string>> {
  // Tolerates 0028 not being applied yet: without the column every bill simply
  // reads as "never printed", which is the safe default.
  try {
    const { data, error } = await supabaseAdmin()
      .from("orders")
      .select("id, printed_at")
      .eq("meal_date", mealDate)
      .not("printed_at", "is", null);
    if (error) {
      warnOnce("0028", "printed_at read failed (has 0028 been applied?):", error.message);
      return new Set();
    }
    return new Set(((data as { id: string }[] | null) ?? []).map((r) => r.id));
  } catch {
    return new Set();
  }
}

export async function setOrdersPrinted(orderIds: string[], printed: boolean): Promise<void> {
  if (orderIds.length === 0) return;
  const sb = supabaseAdmin();
  const PAGE = 200; // keep the `.in()` URL well inside limits
  for (let i = 0; i < orderIds.length; i += PAGE) {
    const { error } = await sb
      .from("orders")
      .update({ printed_at: printed ? new Date().toISOString() : null })
      .in("id", orderIds.slice(i, i + PAGE));
    if (error) throw error;
  }
}

export async function acknowledgeOrderPayment(input: {
  order_id: string;
  method: "cash" | "upi";
  upi_utr?: string | null;
  /** Which UPI account actually received the money. Stamps orders.vpa so the
   *  order reconciles into that account (used for "Admin ordered" orders where
   *  no VPA was assigned at creation). */
  vpa?: string | null;
  recorded_by: string;
}): Promise<{ settled: boolean; amount: number }> {
  const sb = supabaseAdmin();
  const { data: row } = await sb
    .from("orders")
    .select("id, customer_id, total, payment_status")
    .eq("id", input.order_id)
    .maybeSingle();
  if (!row) return { settled: false, amount: 0 };
  const order = row as {
    id: string;
    customer_id: string;
    total: number;
    payment_status: PaymentStatus;
  };
  if (
    order.payment_status === "paid" ||
    order.payment_status === "received" ||
    order.payment_status === "handover"
  ) {
    return { settled: false, amount: 0 };
  }

  const { data: pays } = await sb
    .from("payments")
    .select("amount")
    .eq("order_id", order.id);
  const alreadyPaid =
    ((pays as { amount: number }[] | null) ?? []).reduce(
      (s, p) => s + Number(p.amount),
      0,
    );
  const owe = Math.max(0, Number(order.total) - alreadyPaid);
  /**
   * `delivery_status` is deliberately absent from this patch, and must stay
   * absent. Money arriving is not proof the meal reached the door: a manager
   * acknowledging a payment is reporting a receipt, not witnessing a delivery.
   * Only the rider's slide (`riderMarkDelivered`, lib/db/rider.ts) or a manager
   * explicitly choosing "Delivered" on the Orders page may assert that.
   *
   * This function used to close the stop as well, to cover rounds where the
   * rider never slid. The cost was invented deliveries — an order paid at the
   * counter, or prepaid, read as delivered though nobody had carried it. A paid
   * stop that was never slid now stays `queued` and keeps showing as open on
   * the Delivery board, which is how it gets chased and actually closed.
   */
  const orderUpdate: Record<string, unknown> = { payment_status: "paid" };
  // When acknowledging a UPI receipt, stamp the account that actually got the
  // money so the order reconciles into that VPA (and leaves "Admin ordered").
  if (input.method === "upi" && input.vpa) orderUpdate.vpa = input.vpa;
  if (owe <= 0) {
    // Already covered by partial payments — just flip the status and
    // reconcile any outstanding rider cash that's already pointing here.
    await sb
      .from("payments")
      .update({ reconciled: true })
      .eq("order_id", order.id)
      .eq("reconciled", false);
    await sb.from("orders").update(orderUpdate).eq("id", order.id);
    return { settled: true, amount: 0 };
  }

  const insertRow: Record<string, unknown> = {
    customer_id: order.customer_id,
    order_id: order.id,
    amount: owe,
    method: input.method,
    recorded_by: input.recorded_by,
    // The new payment is implicitly reconciled — admin is acknowledging
    // receipt, so we don't queue this for the rider-handover bulk step.
    reconciled: true,
  };
  if (input.method === "upi" && input.upi_utr) insertRow.upi_utr = input.upi_utr;
  const { error: payErr } = await sb.from("payments").insert(insertRow);
  if (payErr) throw payErr;
  // Mark any pre-existing payment rows for this order as reconciled too,
  // so a rider's earlier 'received' cash collection clears from the
  // unreconciled holding totals once admin acknowledges the order.
  await sb
    .from("payments")
    .update({ reconciled: true })
    .eq("order_id", order.id)
    .eq("reconciled", false);
  const { error: updErr } = await sb
    .from("orders")
    .update(orderUpdate)
    .eq("id", order.id);
  if (updErr) throw updErr;
  return { settled: true, amount: owe };
}

/**
 * Admin-side rider cash handover. Reconciles all unreconciled cash payments
 * the rider recorded and flips their `payment_status='received'` orders to
 * `'handover'`. Mirrors what the rider does via /api/rider/close, but
 * driven from the admin Pending Collections panel so the manager can mark
 * cash received without needing the rider to tap "Day close".
 *
 * Returns the number of payments reconciled and orders settled.
 */
export async function adminMarkRiderHandover(
  riderId: string,
): Promise<{ reconciled: number; settled: number }> {
  const sb = supabaseAdmin();
  // 1. Reconcile any unreconciled cash payments by this rider.
  const { data: pays } = await sb
    .from("payments")
    .select("id, order_id")
    .eq("recorded_by", riderId)
    .eq("method", "cash")
    .eq("reconciled", false);
  const rows = ((pays as unknown) as { id: string; order_id: string | null }[]) ?? [];
  if (rows.length > 0) {
    const ids = rows.map((r) => r.id);
    const { error } = await sb.from("payments").update({ reconciled: true }).in("id", ids);
    if (error) throw error;
  }
  /**
   * 2. Bump received → handover for CASH orders this rider holds (drives the
   *    customer's order out of "pending receivables" for good).
   *
   * Scoped to orders with a cash payment row. A handover is notes changing
   * hands, and door UPI collections also sit at 'received' now — sweeping those
   * into 'handover' would report money as having come back in a bag when it went
   * straight to a Food X VPA and the rider never touched it. Those are
   * finished by `verifyRiderUpiPayments` instead.
   */
  const { data: receivedOrders } = await sb
    .from("orders")
    .select("id")
    .eq("rider_id", riderId)
    .eq("payment_status", "received");
  const receivedIds = (((receivedOrders as unknown) as { id: string }[]) ?? []).map(
    (r) => r.id,
  );
  let settled = 0;
  if (receivedIds.length > 0) {
    const cashRows = await chunkedIn<{ order_id: string | null }>(
      receivedIds,
      (batch) =>
        sb.from("payments").select("order_id").eq("method", "cash").in("order_id", batch),
      "adminMarkRiderHandover.cash",
    );
    const cashBacked = [
      ...new Set(cashRows.map((r) => r.order_id).filter((x): x is string => !!x)),
    ];
    if (cashBacked.length > 0) {
      const { error } = await sb
        .from("orders")
        .update({ payment_status: "handover" })
        .in("id", cashBacked);
      if (error) throw error;
      settled = cashBacked.length;
    }
  }
  return { reconciled: rows.length, settled };
}

export type UpiVerifySkip = {
  order_id: string;
  /**
   * `not_received` — not sitting at 'received' (already verified, or never
   * collected). `has_cash` — a rider took notes for it, so it belongs in the
   * cash handover, not here. `no_upi_payment` — nothing was ever recorded.
   */
  reason: "not_received" | "has_cash" | "no_upi_payment";
};

/**
 * A manager confirms that door-UPI money actually arrived, moving the order from
 * 'received' to 'paid'.
 *
 * This is the second pair of eyes that the cash path has always had at handover.
 * `riderMarkUpiPaid` deliberately stops at 'received': the rider is reporting a
 * payment they cannot prove, and only someone looking at the VPA statement can
 * say it landed. Until then the money is recorded (the payment row is real and
 * counts in revenue) but the order is not declared settled.
 *
 * Unlike `acknowledgeOrderPayment` this records NO new payment row and touches
 * NO other column — the payment already exists and the stop was already
 * delivered by the rider who took the money. It is purely the verification mark.
 */
export async function verifyRiderUpiPayments(input: {
  order_ids: string[];
}): Promise<{ verified: number; amount: number; skipped: UpiVerifySkip[] }> {
  const sb = supabaseAdmin();
  const skipped: UpiVerifySkip[] = [];
  if (input.order_ids.length === 0) return { verified: 0, amount: 0, skipped };

  const orders = await chunkedIn<{ id: string; total: number; payment_status: PaymentStatus }>(
    input.order_ids,
    (batch) => sb.from("orders").select("id, total, payment_status").in("id", batch),
    "verifyRiderUpiPayments.orders",
  );
  const pays = await chunkedIn<{ order_id: string | null; amount: number; method: string }>(
    input.order_ids,
    (batch) => sb.from("payments").select("order_id, amount, method").in("order_id", batch),
    "verifyRiderUpiPayments.payments",
  );
  const cashByOrder = new Map<string, number>();
  const upiByOrder = new Map<string, number>();
  for (const p of pays) {
    if (!p.order_id) continue;
    const target = p.method === "cash" ? cashByOrder : upiByOrder;
    target.set(p.order_id, (target.get(p.order_id) ?? 0) + Number(p.amount));
  }

  const ready: string[] = [];
  let amount = 0;
  for (const o of orders) {
    if (o.payment_status !== "received") {
      skipped.push({ order_id: o.id, reason: "not_received" });
    } else if ((cashByOrder.get(o.id) ?? 0) > 0) {
      skipped.push({ order_id: o.id, reason: "has_cash" });
    } else if ((upiByOrder.get(o.id) ?? 0) <= 0) {
      skipped.push({ order_id: o.id, reason: "no_upi_payment" });
    } else {
      ready.push(o.id);
      amount += upiByOrder.get(o.id) ?? 0;
    }
  }
  if (ready.length === 0) return { verified: 0, amount: 0, skipped };

  // Re-checked in the UPDATE itself, so a stale screen cannot verify an order
  // that moved on between the read above and this write.
  const { error } = await sb
    .from("orders")
    .update({ payment_status: "paid" })
    .in("id", ready)
    .eq("payment_status", "received");
  if (error) throw error;
  return { verified: ready.length, amount: Math.round(amount * 100) / 100, skipped };
}

export type PaymentLedgerRow = {
  id: string;
  customer_id: string;
  order_id: string | null;
  amount: number;
  method: "upi" | "cash";
  upi_utr: string | null;
  recorded_by: string;
  recorded_at: string;
  reconciled: boolean;
  customer: { name: string | null; phone: string };
};

export async function listPaymentsForOrders(
  orderIds: string[],
): Promise<{ order_id: string | null; amount: number; method: "cash" | "upi" }[]> {
  if (!orderIds.length) return [];
  try {
    return await chunkedIn<{ order_id: string | null; amount: number; method: "cash" | "upi" }>(
      orderIds,
      (batch) =>
        supabaseAdmin().from("payments").select("order_id, amount, method").in("order_id", batch),
      "listPaymentsForOrders",
    );
  } catch {
    return [];
  }
}

export async function listPayments(
  limit = 200,
  range?: { from?: string; to?: string },
): Promise<PaymentLedgerRow[]> {
  try {
    let q = supabaseAdmin()
      .from("payments")
      .select(
        "id, customer_id, order_id, amount, method, upi_utr, recorded_by, recorded_at, reconciled, customer:customers(name, phone)",
      )
      .order("recorded_at", { ascending: false })
      .limit(limit);
    if (range?.from) q = q.gte("recorded_at", `${range.from}T00:00:00+05:30`);
    if (range?.to) q = q.lte("recorded_at", `${range.to}T23:59:59.999+05:30`);
    const { data } = await q;
    return ((data as unknown) as PaymentLedgerRow[]) ?? [];
  } catch {
    return [];
  }
}

export type WeeklyOutstandingRow = {
  customer_id: string;
  customer_name: string | null;
  customer_phone: string;
  outstanding: number;
  order_count: number;
};

export async function weeklyOutstanding(): Promise<WeeklyOutstandingRow[]> {
  try {
    const sb = supabaseAdmin();
    // All-time outstanding across ALL payment terms (weekly, prepaid, cod) —
    // not just weekly. An order counts as outstanding unless it has been
    // marked paid (the Verify-UTR flow sets payment_status="paid" without
    // writing a payment row, so we must exclude those here) or already has
    // enough payments recorded against it to cover its total.
    // PostgREST caps each response at 1000 rows, so we page through the full
    // result set explicitly — otherwise outstanding orders past the first
    // page are silently dropped. Ordering by id keeps the pages stable.
    const PAGE = 1000;
    type OrderLite = {
      id: string;
      customer_id: string;
      total: number;
      payment_status: PaymentStatus;
      customer: { id: string; name: string | null; phone: string } | null;
    };
    const orders: OrderLite[] = [];
    for (let start = 0; ; start += PAGE) {
      const { data, error } = await sb
        .from("orders")
        .select(
          "id, customer_id, total, payment_status, customer:customers(id, name, phone)",
        )
        .neq("delivery_status", "canceled")
        .neq("payment_status", "paid")
        .order("id")
        .range(start, start + PAGE - 1);
      if (error) throw error;
      const batch = ((data as unknown) as OrderLite[]) ?? [];
      orders.push(...batch);
      if (batch.length < PAGE) break;
    }

    // Outstanding = order total MINUS payments recorded against that order.
    // Fetch payments in chunks of order ids (to keep the `in(...)` list short)
    // and page each chunk for the same 1000-row-cap reason.
    const orderIds = orders.map((o) => o.id);
    const paidByOrder = new Map<string, number>();
    const ID_CHUNK = 300;
    for (let i = 0; i < orderIds.length; i += ID_CHUNK) {
      const chunk = orderIds.slice(i, i + ID_CHUNK);
      for (let start = 0; ; start += PAGE) {
        const { data, error } = await sb
          .from("payments")
          .select("order_id, amount")
          .in("order_id", chunk)
          .order("order_id")
          .range(start, start + PAGE - 1);
        if (error) throw error;
        const batch =
          ((data as unknown) as { order_id: string | null; amount: number }[]) ?? [];
        for (const p of batch) {
          if (p.order_id)
            paidByOrder.set(p.order_id, (paidByOrder.get(p.order_id) ?? 0) + Number(p.amount));
        }
        if (batch.length < PAGE) break;
      }
    }

    const byCustomer = new Map<string, WeeklyOutstandingRow>();
    for (const o of orders) {
      const owe = Math.max(0, Number(o.total) - (paidByOrder.get(o.id) ?? 0));
      const key = o.customer_id;
      const existing = byCustomer.get(key);
      if (existing) {
        existing.outstanding += owe;
        existing.order_count += 1;
      } else {
        byCustomer.set(key, {
          customer_id: key,
          customer_name: o.customer?.name ?? null,
          customer_phone: o.customer?.phone ?? "",
          outstanding: owe,
          order_count: 1,
        });
      }
    }
    return [...byCustomer.values()]
      .filter((r) => r.outstanding > 0)
      .sort((a, b) => b.outstanding - a.outstanding);
  } catch {
    return [];
  }
}

// ── Outstanding, grouped Campaign → Customer → Orders ─────────────────────────

/**
 * Outstanding as the settle-at-door flow sees it: per order, carrying the mode
 * the rider reported. Distinct from `OutstandingOrder` below, which the
 * collections panels use and which carries campaign + line items instead.
 * Both survived the merge of two parallel payment rebuilds; renamed so they can
 * coexist rather than one silently winning.
 */
export type SettleOutstandingOrder = {
  order_id: string;
  meal_date: string;
  meal_type: MealType;
  total: number;
  paid: number;
  outstanding: number;
  payment_status: PaymentStatus;
  delivery_payment_mode: DeliveryPaymentMode | null;
};

export type SettleOutstandingCustomer = {
  customer_id: string;
  customer_name: string | null;
  customer_phone: string;
  outstanding: number;
  orders: SettleOutstandingOrder[];
};

export type SettleOutstandingCampaign = {
  menu_id: string;
  title: string;
  meal_type: MealType;
  meal_date: string;
  outstanding: number;
  order_count: number;
  customers: SettleOutstandingCustomer[];
};

/**
 * The same all-time outstanding set as weeklyOutstanding(), but nested one level
 * deeper: each campaign (menu) lists the customers who still owe on it, and each
 * customer carries the specific orders making up their balance.
 */
export async function outstandingByCampaign(): Promise<SettleOutstandingCampaign[]> {
  try {
    const sb = supabaseAdmin();
    const PAGE = 1000;
    type Row = {
      id: string;
      customer_id: string;
      menu_id: string;
      meal_date: string;
      meal_type: MealType;
      total: number;
      payment_status: PaymentStatus;
      delivery_payment_mode: DeliveryPaymentMode | null;
      customer: { id: string; name: string | null; phone: string } | null;
      menu: { title: string } | null;
    };
    const orders: Row[] = [];
    for (let start = 0; ; start += PAGE) {
      const { data, error } = await sb
        .from("orders")
        .select(
          "id, customer_id, menu_id, meal_date, meal_type, total, payment_status, delivery_payment_mode, customer:customers(id, name, phone), menu:menus(title)",
        )
        .neq("delivery_status", "canceled")
        .neq("payment_status", "paid")
        .order("id")
        .range(start, start + PAGE - 1);
      if (error) throw error;
      const batch = ((data as unknown) as Row[]) ?? [];
      orders.push(...batch);
      if (batch.length < PAGE) break;
    }

    const orderIds = orders.map((o) => o.id);
    const paidByOrder = new Map<string, number>();
    const ID_CHUNK = 300;
    for (let i = 0; i < orderIds.length; i += ID_CHUNK) {
      const chunk = orderIds.slice(i, i + ID_CHUNK);
      for (let start = 0; ; start += PAGE) {
        const { data, error } = await sb
          .from("payments")
          .select("order_id, amount")
          .in("order_id", chunk)
          .order("order_id")
          .range(start, start + PAGE - 1);
        if (error) throw error;
        const batch =
          ((data as unknown) as { order_id: string | null; amount: number }[]) ?? [];
        for (const p of batch) {
          if (p.order_id)
            paidByOrder.set(p.order_id, (paidByOrder.get(p.order_id) ?? 0) + Number(p.amount));
        }
        if (batch.length < PAGE) break;
      }
    }

    const campaigns = new Map<string, SettleOutstandingCampaign>();
    const custByCampaign = new Map<string, Map<string, SettleOutstandingCustomer>>();
    for (const o of orders) {
      const owe = Math.max(0, Number(o.total) - (paidByOrder.get(o.id) ?? 0));
      if (owe <= 0) continue;
      let camp = campaigns.get(o.menu_id);
      if (!camp) {
        camp = {
          menu_id: o.menu_id,
          title: o.menu?.title ?? "—",
          meal_type: o.meal_type,
          meal_date: o.meal_date,
          outstanding: 0,
          order_count: 0,
          customers: [],
        };
        campaigns.set(o.menu_id, camp);
        custByCampaign.set(o.menu_id, new Map());
      }
      camp.outstanding += owe;
      camp.order_count += 1;
      const custMap = custByCampaign.get(o.menu_id)!;
      let cust = custMap.get(o.customer_id);
      if (!cust) {
        cust = {
          customer_id: o.customer_id,
          customer_name: o.customer?.name ?? null,
          customer_phone: o.customer?.phone ?? "",
          outstanding: 0,
          orders: [],
        };
        custMap.set(o.customer_id, cust);
        camp.customers.push(cust);
      }
      cust.outstanding += owe;
      cust.orders.push({
        order_id: o.id,
        meal_date: o.meal_date,
        meal_type: o.meal_type,
        total: Number(o.total),
        paid: paidByOrder.get(o.id) ?? 0,
        outstanding: owe,
        payment_status: o.payment_status,
        delivery_payment_mode: o.delivery_payment_mode,
      });
    }
    const result = [...campaigns.values()];
    for (const c of result) c.customers.sort((a, b) => b.outstanding - a.outstanding);
    result.sort(
      (a, b) =>
        b.meal_date.localeCompare(a.meal_date) || a.meal_type.localeCompare(b.meal_type),
    );
    return result;
  } catch {
    return [];
  }
}

/**
 * Clear a batch of orders by recording a payment (UPI or cash) against EACH one
 * for its still-outstanding amount. Unlike the old lump settlement, these carry
 * an order_id, so the outstanding views actually reflect the settlement.
 *
 * Delivered orders only, and never a cancelled one. This took up to 500 ids and
 * recorded money against every one of them without checking either — so it could
 * book payment for a meal that had not gone out, or for one that was cancelled,
 * and the ledger is what /outstanding and /profile compute a customer's dues
 * from. Refused ids are reported in `skipped` rather than dropped.
 */
export async function settleOrders(input: {
  orderIds: string[];
  method: "upi" | "cash";
  recordedBy: string;
}): Promise<{ ok: boolean; settled: number; skipped: number; error?: string }> {
  try {
    const sb = supabaseAdmin();
    if (input.orderIds.length === 0) return { ok: true, settled: 0, skipped: 0 };

    // The route accepts up to 500 ids, which is past what a single `.in()` URL
    // survives — settling a large selection used to fail or silently drop rows.
    const all = await chunkedIn<{
      id: string;
      customer_id: string;
      total: number;
      delivery_status: DeliveryStatus;
    }>(
      input.orderIds,
      (batch) =>
        sb.from("orders").select("id, customer_id, total, delivery_status").in("id", batch),
      "settleOrders.orders",
    );
    const ords = all.filter((o) => o.delivery_status === "delivered");
    const skipped = all.length - ords.length;
    const payRows = await chunkedIn<{ order_id: string | null; amount: number }>(
      input.orderIds,
      (batch) => sb.from("payments").select("order_id, amount").in("order_id", batch),
      "settleOrders.payments",
    );
    const paid = new Map<string, number>();
    for (const p of payRows) {
      if (p.order_id) paid.set(p.order_id, (paid.get(p.order_id) ?? 0) + Number(p.amount));
    }

    const inserts = ords
      .map((o) => ({ o, owe: Math.max(0, Number(o.total) - (paid.get(o.id) ?? 0)) }))
      .filter((x) => x.owe > 0)
      .map((x) => ({
        customer_id: x.o.customer_id,
        order_id: x.o.id,
        amount: x.owe,
        method: input.method,
        recorded_by: input.recordedBy,
        reconciled: true,
      }));
    if (inserts.length === 0) return { ok: true, settled: 0, skipped };
    const { error: insErr } = await sb.from("payments").insert(inserts);
    if (insErr) throw insErr;
    return { ok: true, settled: inserts.length, skipped };
  } catch (err) {
    return { ok: false, settled: 0, skipped: 0, error: (err as Error).message };
  }
}

export type DailySales = {
  orders: number;
  gross: number;
  delivery: number;
  net: number;
  paid: number;
  pending: number;
  cod: number;
  weekly: number;
};

export async function dailySalesSummary(
  from: string,
  to: string = from,
): Promise<DailySales> {
  const empty: DailySales = {
    orders: 0,
    gross: 0,
    delivery: 0,
    net: 0,
    paid: 0,
    pending: 0,
    cod: 0,
    weekly: 0,
  };
  try {
    const rows = await fetchAllPaged<{
      total: number;
      delivery_fee: number;
      subtotal: number;
      payment_status: PaymentStatus;
    }>((lo, hi) =>
      supabaseAdmin()
        .from("orders")
        .select("total, delivery_fee, subtotal, payment_status, delivery_status, meal_date")
        .gte("meal_date", from)
        .lte("meal_date", to)
        .neq("delivery_status", "canceled")
        .range(lo, hi),
    );
    const sum: DailySales = { ...empty };
    for (const r of rows) {
      sum.orders += 1;
      sum.gross += Number(r.total);
      sum.delivery += Number(r.delivery_fee);
      sum.net += Number(r.subtotal);
      if (
        r.payment_status === "paid" ||
        r.payment_status === "received" ||
        r.payment_status === "handover"
      )
        sum.paid += Number(r.total);
      if (r.payment_status === "pending") sum.pending += Number(r.total);
      if (r.payment_status === "cod") sum.cod += Number(r.total);
      if (r.payment_status === "weekly") sum.weekly += Number(r.total);
    }
    return sum;
  } catch {
    return empty;
  }
}

/** Per-day breakdown for the date range — used by CSV export. */
export type DailySalesRow = DailySales & { meal_date: string };

export async function dailySalesByDay(
  from: string,
  to: string,
): Promise<DailySalesRow[]> {
  try {
    const { data } = await supabaseAdmin()
      .from("orders")
      .select("total, delivery_fee, subtotal, payment_status, delivery_status, meal_date")
      .gte("meal_date", from)
      .lte("meal_date", to)
      .neq("delivery_status", "canceled");
    if (!data) return [];
    const rows = data as Array<{
      total: number;
      delivery_fee: number;
      subtotal: number;
      payment_status: PaymentStatus;
      meal_date: string;
    }>;
    const byDay = new Map<string, DailySalesRow>();
    for (const r of rows) {
      const k = r.meal_date;
      const cur = byDay.get(k) ?? {
        meal_date: k,
        orders: 0,
        gross: 0,
        delivery: 0,
        net: 0,
        paid: 0,
        pending: 0,
        cod: 0,
        weekly: 0,
      };
      cur.orders += 1;
      cur.gross += Number(r.total);
      cur.delivery += Number(r.delivery_fee);
      cur.net += Number(r.subtotal);
      if (
        r.payment_status === "paid" ||
        r.payment_status === "received" ||
        r.payment_status === "handover"
      )
        cur.paid += Number(r.total);
      if (r.payment_status === "pending") cur.pending += Number(r.total);
      if (r.payment_status === "cod") cur.cod += Number(r.total);
      if (r.payment_status === "weekly") cur.weekly += Number(r.total);
      byDay.set(k, cur);
    }
    return [...byDay.values()].sort((a, b) => a.meal_date.localeCompare(b.meal_date));
  } catch {
    return [];
  }
}

/* ---------- Sales & Revenue helpers (used by /admin/payments) ---------- */

/**
 * Distinct campaigns (`menu_id`s) that had at least one non-cancelled order
 * in the date range. Used by the Campaigns KPI tile.
 */
export async function campaignsCountInRange(from: string, to: string = from): Promise<number> {
  try {
    const { data } = await supabaseAdmin()
      .from("orders")
      .select("menu_id")
      .gte("meal_date", from)
      .lte("meal_date", to)
      .neq("delivery_status", "canceled");
    if (!data) return 0;
    const set = new Set<string>();
    for (const r of data as { menu_id: string }[]) set.add(r.menu_id);
    return set.size;
  } catch {
    return 0;
  }
}

export type OutstandingOrder = {
  order_id: string;
  /** Campaign the order belongs to — powers the "By campaign" grouping. Two
   *  menus can share a meal_date, so we group on menu_id, not date+meal. */
  menu_id: string;
  menu_title: string;
  meal_date: string;
  meal_type: string;
  total: number;
  /** Amount still due after subtracting collected payments. */
  due: number;
  bucket: "cod" | "weekly" | "monthly" | "upi_awaiting";
  /** Line items in the order — surfaces inside the accordion drill-down. */
  items: { label: string; quantity: number }[];
};

export type CustomerOutstandingRow = {
  customer_id: string;
  customer_name: string | null;
  customer_phone: string;
  cod_owed: number;
  weekly_owed: number;
  monthly_owed: number;
  upi_awaiting: number;
  total: number;
  /** ISO date of the oldest unpaid order — drives the aging hint. */
  oldest_unpaid_date: string | null;
  /** Per-order rows that make up the outstanding total — used for the
   *  accordion drill-down in the admin Payments panel. Ordered
   *  oldest-first. */
  orders: OutstandingOrder[];
};

/**
 * Per-customer pending breakdown across all term types — covers
 * cod / weekly / monthly / upi-awaiting. Excludes cancelled orders, subtracts
 * payments already recorded against each order.
 *
 * Optional date range narrows the order set; when omitted, all-time.
 */
export async function customerOutstanding(range?: {
  from: string;
  to: string;
}): Promise<CustomerOutstandingRow[]> {
  try {
    const sb = supabaseAdmin();
    // Page past PostgREST's 1000-row cap — the outstanding universe is large
    // (thousands of unpaid orders across all time), so an unbounded select would
    // silently drop bills and hide a customer's older dues.
    type Row = {
      id: string;
      menu_id: string;
      meal_date: string;
      meal_type: string;
      customer_id: string;
      total: number;
      payment_status: PaymentStatus;
      payment_term_snapshot: "cod" | "weekly" | "prepaid" | "monthly";
      customer: { id: string; name: string | null; phone: string } | null;
      menu: { title: string | null } | null;
    };
    const orders = await fetchAllPaged<Row>((lo, hi) => {
      let q = sb
        .from("orders")
        .select(
          "id, menu_id, meal_date, meal_type, customer_id, total, payment_status, payment_term_snapshot, customer:customers(id, name, phone), menu:menus(title)",
        )
        .neq("delivery_status", "canceled");
      if (range?.from) q = q.gte("meal_date", range.from);
      if (range?.to) q = q.lte("meal_date", range.to);
      // supabase-js types the embedded to-one relation as an array; the select
      // yields a single object. Bridge it the same way the pre-pagination code
      // did (an `as unknown` cast).
      return q.range(lo, hi) as unknown as PromiseLike<{ data: Row[] | null; error: unknown }>;
    });

    if (orders.length === 0) return [];

    // Sum payments per order (subtract from term dues) + pull line items for the
    // accordion — both chunked + paged so nothing is dropped at scale.
    const orderIds = orders.map((o) => o.id);
    const paidByOrder = await paidByOrderMap(sb, orderIds);
    const itemsByOrder = await itemsByOrderMap(sb, orderIds);

    const byCustomer = new Map<string, CustomerOutstandingRow>();
    for (const o of orders) {
      const total = Number(o.total);
      const cash = paidByOrder.get(o.id) ?? 0;
      // 'received' and 'handover' indicate cash already collected (and possibly
      // reconciled) — for the customer's books they're considered paid.
      const isPaid =
        o.payment_status === "paid" ||
        o.payment_status === "received" ||
        o.payment_status === "handover";

      let codOwed = 0;
      let weeklyOwed = 0;
      let monthlyOwed = 0;
      let upiAwaiting = 0;
      if (!isPaid) {
        const owed = Math.max(0, total - cash);
        if (owed > 0) {
          // Bucket by the *live* payment_status first, falling back to the
          // term snapshot. An order can be placed prepaid but flipped to COD at
          // the door (status=cod, term=prepaid) — keying off term_snapshot alone
          // dropped those 40-odd bills entirely. The trailing `else` treats any
          // other unpaid state as cash owed, so no bill is ever silently skipped.
          if (o.payment_status === "cod" || o.payment_term_snapshot === "cod") {
            codOwed = owed;
          } else if (o.payment_status === "weekly" || o.payment_term_snapshot === "weekly") {
            weeklyOwed = owed;
          } else if (o.payment_status === "monthly" || o.payment_term_snapshot === "monthly") {
            monthlyOwed = owed;
          } else if (o.payment_status === "pending") {
            // Customer chose UPI but admin hasn't verified the UTR yet.
            upiAwaiting = owed;
          } else {
            codOwed = owed;
          }
        }
      }
      const ordersTotalDue = codOwed + weeklyOwed + monthlyOwed + upiAwaiting;
      if (ordersTotalDue <= 0) continue;

      const bucket: OutstandingOrder["bucket"] =
        codOwed > 0
          ? "cod"
          : weeklyOwed > 0
            ? "weekly"
            : monthlyOwed > 0
              ? "monthly"
              : "upi_awaiting";
      const orderEntry: OutstandingOrder = {
        order_id: o.id,
        menu_id: o.menu_id,
        menu_title: o.menu?.title ?? `${o.meal_type} · ${o.meal_date}`,
        meal_date: o.meal_date,
        meal_type: o.meal_type,
        total,
        due: ordersTotalDue,
        bucket,
        items: itemsByOrder.get(o.id) ?? [],
      };

      const existing = byCustomer.get(o.customer_id);
      if (existing) {
        existing.cod_owed += codOwed;
        existing.weekly_owed += weeklyOwed;
        existing.monthly_owed += monthlyOwed;
        existing.upi_awaiting += upiAwaiting;
        existing.total += ordersTotalDue;
        existing.orders.push(orderEntry);
        if (!existing.oldest_unpaid_date || o.meal_date < existing.oldest_unpaid_date) {
          existing.oldest_unpaid_date = o.meal_date;
        }
      } else {
        byCustomer.set(o.customer_id, {
          customer_id: o.customer_id,
          customer_name: o.customer?.name ?? null,
          customer_phone: o.customer?.phone ?? "",
          cod_owed: codOwed,
          weekly_owed: weeklyOwed,
          monthly_owed: monthlyOwed,
          upi_awaiting: upiAwaiting,
          total: ordersTotalDue,
          oldest_unpaid_date: o.meal_date,
          orders: [orderEntry],
        });
      }
    }
    // Sort each customer's drill-down rows oldest-first so the accordion
    // surfaces the longest-outstanding order at the top.
    for (const row of byCustomer.values()) {
      row.orders.sort((a, b) => a.meal_date.localeCompare(b.meal_date));
    }
    return [...byCustomer.values()].sort((a, b) => b.total - a.total);
  } catch (err) {
    console.warn("customerOutstanding skipped:", (err as Error).message);
    return [];
  }
}

export type RiderCashOrder = {
  order_id: string;
  meal_date: string;
  meal_type: string;
  total: number;
  customer_id: string;
  customer_name: string | null;
  customer_phone: string;
  items: { label: string; quantity: number }[];
};

export type RiderCashRow = {
  rider_id: string;
  rider_name: string;
  phone: string;
  cash_held: number;
  stops: number;
  unreconciled_payment_count: number;
  /** Orders the rider has collected cash for but admin hasn't acknowledged. */
  orders: RiderCashOrder[];
};

export type UpiVpaOutstandingRow = {
  vpa: string;
  total: number;
  order_count: number;
  customer_count: number;
  orders: {
    order_id: string;
    meal_date: string;
    meal_type: string;
    total: number;
    due: number;
    upi_utr: string | null;
    customer_id: string;
    customer_name: string | null;
    customer_phone: string;
    items: { label: string; quantity: number }[];
  }[];
};

/**
 * Pending UPI-awaiting orders grouped by the VPA they were stamped with at
 * checkout. Powers the UPI accounts sub-tab — admin can reconcile per VPA
 * against their bank statement and acknowledge each order individually.
 */
export async function upiVpaOutstanding(range?: {
  from: string;
  to: string;
}): Promise<UpiVpaOutstandingRow[]> {
  try {
    const sb = supabaseAdmin();
    // Page past the 1000-row cap (see customerOutstanding) so no awaiting-UPI
    // order is silently dropped from the reconciliation list.
    type Row = {
      id: string;
      meal_date: string;
      meal_type: string;
      customer_id: string;
      total: number;
      upi_utr: string | null;
      vpa: string | null;
      source: string | null;
      customer: { id: string; name: string | null; phone: string } | null;
    };
    const orders = await fetchAllPaged<Row>((lo, hi) => {
      let q = sb
        .from("orders")
        .select(
          "id, meal_date, meal_type, customer_id, total, payment_status, payment_term_snapshot, upi_utr, vpa, source, customer:customers(id, name, phone)",
        )
        .eq("payment_status", "pending")
        .neq("delivery_status", "canceled");
      if (range?.from) q = q.gte("meal_date", range.from);
      if (range?.to) q = q.lte("meal_date", range.to);
      return q.range(lo, hi) as unknown as PromiseLike<{ data: Row[] | null; error: unknown }>;
    });
    if (orders.length === 0) return [];

    // Subtract partial payments so each row reflects what's actually owed +
    // pull line items — chunked + paged to stay correct at scale.
    const orderIds = orders.map((o) => o.id);
    const paidByOrder = await paidByOrderMap(sb, orderIds);
    const itemsByOrder = await itemsByOrderMap(sb, orderIds);

    const ADMIN_GROUP = "Admin ordered";
    const byVpa = new Map<string, UpiVpaOutstandingRow>();
    for (const o of orders) {
      const due = Math.max(0, Number(o.total) - (paidByOrder.get(o.id) ?? 0));
      if (due <= 0) continue;
      // Admin call-in orders can't be tied to a real UPI account (we don't know
      // where the customer will pay), so they group under "Admin ordered"
      // regardless of any VPA that was historically stamped. Customer orders
      // without a VPA can't be attributed either — skip them.
      const key = o.source === "admin" ? ADMIN_GROUP : o.vpa;
      if (!key) continue;
      const row = byVpa.get(key) ?? {
        vpa: key,
        total: 0,
        order_count: 0,
        customer_count: 0,
        orders: [],
      };
      row.total += due;
      row.order_count += 1;
      row.orders.push({
        order_id: o.id,
        meal_date: o.meal_date,
        meal_type: o.meal_type,
        total: Number(o.total),
        due,
        upi_utr: o.upi_utr,
        customer_id: o.customer_id,
        customer_name: o.customer?.name ?? null,
        customer_phone: o.customer?.phone ?? "",
        items: itemsByOrder.get(o.id) ?? [],
      });
      byVpa.set(key, row);
    }
    // Compute customer counts + sort each VPA's orders oldest-first.
    for (const row of byVpa.values()) {
      row.customer_count = new Set(row.orders.map((o) => o.customer_id)).size;
      row.orders.sort((a, b) => a.meal_date.localeCompare(b.meal_date));
    }
    return [...byVpa.values()].sort((a, b) => b.total - a.total);
  } catch (err) {
    console.warn("upiVpaOutstanding skipped:", (err as Error).message);
    return [];
  }
}

/**
 * Cash physically with each rider — the sum of orders they marked
 * `payment_status='received'` (collected from customer, not yet handed
 * to admin) plus any unreconciled cash payments they recorded. Sorted
 * by cash held desc.
 */
export async function riderCashHolding(): Promise<RiderCashRow[]> {
  try {
    const sb = supabaseAdmin();
    const [ordersRes, paysRes, ridersRes] = await Promise.all([
      sb
        .from("orders")
        .select(
          "id, rider_id, total, payment_status, meal_date, meal_type, customer_id, customer:customers(id, name, phone)",
        )
        .eq("payment_status", "received")
        .not("rider_id", "is", null),
      sb
        .from("payments")
        .select("recorded_by")
        .eq("method", "cash")
        .eq("reconciled", false),
      sb.from("riders").select("id, name, phone"),
    ]);

    const orderRows = ((ordersRes.data as unknown) as Array<{
      id: string;
      rider_id: string;
      total: number;
      meal_date: string;
      meal_type: string;
      customer_id: string;
      customer: { id: string; name: string | null; phone: string } | null;
    }>) ?? [];

    // Pull line items in one batched query so the accordion can show what
    // each order contained without per-row roundtrips.
    const orderIds = orderRows.map((o) => o.id);
    const itemsByOrder = new Map<string, { label: string; quantity: number }[]>();
    if (orderIds.length > 0) {
      const itemRows = await chunkedIn<{ order_id: string; label: string; quantity: number }>(
        orderIds,
        (batch) =>
          sb.from("order_items").select("order_id, label, quantity").in("order_id", batch),
        "riderCashHolding",
      );
      for (const it of ((itemRows as unknown) as {
        order_id: string;
        label: string;
        quantity: number;
      }[]) ?? []) {
        const list = itemsByOrder.get(it.order_id) ?? [];
        list.push({ label: it.label, quantity: Number(it.quantity) });
        itemsByOrder.set(it.order_id, list);
      }
    }

    const heldByRider = new Map<
      string,
      { amount: number; stops: number; orders: RiderCashOrder[] }
    >();
    for (const o of orderRows) {
      if (!o.rider_id) continue;
      const existing =
        heldByRider.get(o.rider_id) ?? { amount: 0, stops: 0, orders: [] };
      existing.amount += Number(o.total);
      existing.stops += 1;
      existing.orders.push({
        order_id: o.id,
        meal_date: o.meal_date,
        meal_type: o.meal_type,
        total: Number(o.total),
        customer_id: o.customer_id,
        customer_name: o.customer?.name ?? null,
        customer_phone: o.customer?.phone ?? "",
        items: itemsByOrder.get(o.id) ?? [],
      });
      heldByRider.set(o.rider_id, existing);
    }

    const unreconciledByRider = new Map<string, number>();
    for (const p of ((paysRes.data as unknown) as Array<{ recorded_by: string }>) ?? []) {
      unreconciledByRider.set(p.recorded_by, (unreconciledByRider.get(p.recorded_by) ?? 0) + 1);
    }

    const ridersById = new Map<string, { id: string; name: string; phone: string }>();
    for (const r of ((ridersRes.data as unknown) as Array<{
      id: string;
      name: string;
      phone: string;
    }>) ?? []) {
      ridersById.set(r.id, r);
    }

    const rows: RiderCashRow[] = [];
    const allRiderIds = new Set<string>([
      ...heldByRider.keys(),
      ...unreconciledByRider.keys(),
    ]);
    for (const rid of allRiderIds) {
      const rider = ridersById.get(rid);
      if (!rider) continue;
      const held = heldByRider.get(rid);
      const orders = held?.orders ?? [];
      orders.sort((a, b) => a.meal_date.localeCompare(b.meal_date));
      rows.push({
        rider_id: rid,
        rider_name: rider.name,
        phone: rider.phone,
        cash_held: held?.amount ?? 0,
        stops: held?.stops ?? 0,
        unreconciled_payment_count: unreconciledByRider.get(rid) ?? 0,
        orders,
      });
    }
    return rows
      .filter((r) => r.cash_held > 0 || r.unreconciled_payment_count > 0)
      .sort((a, b) => b.cash_held - a.cash_held);
  } catch (err) {
    console.warn("riderCashHolding skipped:", (err as Error).message);
    return [];
  }
}

export type CampaignRevenueRow = {
  menu_id: string;
  title: string;
  meal_type: MealType;
  meal_date: string;
  order_count: number;
  revenue: number;
  collected: number;
  outstanding: number;
};

/**
 * Per-campaign revenue rollup for a date range. Used by the Sales & Revenue
 * tab's "Revenue by campaign" table. Cancelled orders are excluded from
 * orders / revenue / outstanding; payments are counted regardless of order
 * cancellation (admins sometimes record refund-style cash flows).
 */
export async function revenueByCampaign(
  from: string,
  to: string = from,
): Promise<CampaignRevenueRow[]> {
  try {
    const sb = supabaseAdmin();
    const menusRes = await sb
      .from("menus")
      .select("id, title, meal_type, meal_date")
      .gte("meal_date", from)
      .lte("meal_date", to)
      .order("meal_date", { ascending: false })
      .order("meal_type");
    const menus = ((menusRes.data as unknown) as Array<{
      id: string;
      title: string;
      meal_type: MealType;
      meal_date: string;
    }>) ?? [];

    // Paginate orders with their payments embedded — fixes the 1000-row cap
    // (revenue undercounted on month/all ranges) and drops the heavy
    // .in(orderIds) lookup that bloated the request on large windows.
    type RawOrder = {
      id: string;
      menu_id: string;
      total: number;
      payment_status: PaymentStatus;
      payment_term_snapshot: "cod" | "weekly" | "prepaid" | "monthly";
      delivery_status: "queued" | "out" | "delivered" | "canceled";
      payments: Array<{ amount: number }>;
    };
    const orders = await fetchAllPaged<RawOrder>((lo, hi) =>
      sb
        .from("orders")
        .select(
          "id, menu_id, total, payment_status, payment_term_snapshot, delivery_status, payments(amount)",
        )
        .gte("meal_date", from)
        .lte("meal_date", to)
        .range(lo, hi),
    );

    const paidByOrder = new Map<string, number>();
    for (const o of orders) {
      const sum = (o.payments ?? []).reduce((s, p) => s + Number(p.amount), 0);
      if (sum) paidByOrder.set(o.id, sum);
    }

    const acc = new Map<string, CampaignRevenueRow>();
    for (const m of menus) {
      acc.set(m.id, {
        menu_id: m.id,
        title: m.title,
        meal_type: m.meal_type,
        meal_date: m.meal_date,
        order_count: 0,
        revenue: 0,
        collected: 0,
        outstanding: 0,
      });
    }
    for (const o of orders) {
      const row = acc.get(o.menu_id);
      if (!row) continue;
      const total = Number(o.total);
      const cash = paidByOrder.get(o.id) ?? 0;
      if (o.delivery_status !== "canceled") {
        row.order_count += 1;
        row.revenue += total;
      }
      // Collected counts payments regardless of cancellation status —
      // a refund / cancelled-but-already-paid order still represents money
      // that came in. Flip if you want stricter semantics later.
      row.collected += cash;
      const isPaid =
        o.payment_status === "paid" ||
        o.payment_status === "received" ||
        o.payment_status === "handover";
      if (!isPaid && o.delivery_status !== "canceled") {
        if (
          o.payment_term_snapshot === "cod" ||
          o.payment_term_snapshot === "weekly" ||
          o.payment_term_snapshot === "monthly"
        ) {
          row.outstanding += Math.max(0, total - cash);
        } else if (
          o.payment_term_snapshot === "prepaid" &&
          o.payment_status === "pending"
        ) {
          row.outstanding += Math.max(0, total - cash);
        }
      }
    }
    return [...acc.values()]
      .filter((r) => r.order_count > 0 || r.collected > 0)
      .sort((a, b) => {
        if (a.meal_date !== b.meal_date) return b.meal_date.localeCompare(a.meal_date);
        return a.meal_type.localeCompare(b.meal_type);
      });
  } catch (err) {
    console.warn("revenueByCampaign skipped:", (err as Error).message);
    return [];
  }
}

export type RiderPerformanceRow = {
  rider_id: string;
  rider_name: string;
  phone: string;
  delivered: number;
  collected: number;
  /** Stops the rider was assigned in the range (any status). */
  assigned: number;
};

/**
 * Per-rider deliveries + cash collected in a date range. Powers the
 * "Rider performance" table on the Sales & Revenue tab.
 *
 * - `delivered`: count of orders this rider has marked delivered with
 *   meal_date in range.
 * - `collected`: sum of cash payments recorded by this rider with
 *   recorded_at in range (regardless of which day's order it covered).
 * - `assigned`: count of orders this rider was on the hook for in range.
 */
export async function riderPerformanceInRange(
  from: string,
  to: string = from,
): Promise<RiderPerformanceRow[]> {
  try {
    const sb = supabaseAdmin();
    const [ordersRes, paysRes, ridersRes] = await Promise.all([
      sb
        .from("orders")
        .select("rider_id, delivery_status, meal_date")
        .gte("meal_date", from)
        .lte("meal_date", to)
        .not("rider_id", "is", null),
      sb
        .from("payments")
        .select("recorded_by, amount, method, recorded_at")
        .eq("method", "cash")
        .gte("recorded_at", `${from}T00:00:00+05:30`)
        .lte("recorded_at", `${to}T23:59:59.999+05:30`),
      sb.from("riders").select("id, name, phone"),
    ]);

    const ridersById = new Map<string, { id: string; name: string; phone: string }>();
    for (const r of ((ridersRes.data as unknown) as Array<{
      id: string;
      name: string;
      phone: string;
    }>) ?? []) {
      ridersById.set(r.id, r);
    }

    const stats = new Map<string, { delivered: number; assigned: number; collected: number }>();
    for (const o of ((ordersRes.data as unknown) as Array<{
      rider_id: string;
      delivery_status: "queued" | "out" | "delivered" | "canceled";
    }>) ?? []) {
      if (!o.rider_id) continue;
      const cur = stats.get(o.rider_id) ?? { delivered: 0, assigned: 0, collected: 0 };
      if (o.delivery_status !== "canceled") cur.assigned += 1;
      if (o.delivery_status === "delivered") cur.delivered += 1;
      stats.set(o.rider_id, cur);
    }
    for (const p of ((paysRes.data as unknown) as Array<{
      recorded_by: string;
      amount: number;
    }>) ?? []) {
      // Only count payments recorded by an actual rider id (skips admin-recorded
      // payments where recorded_by is a phone or admin user).
      if (!p.recorded_by || !ridersById.has(p.recorded_by)) continue;
      const cur = stats.get(p.recorded_by) ?? {
        delivered: 0,
        assigned: 0,
        collected: 0,
      };
      cur.collected += Number(p.amount);
      stats.set(p.recorded_by, cur);
    }

    const rows: RiderPerformanceRow[] = [];
    for (const [riderId, s] of stats) {
      const r = ridersById.get(riderId);
      if (!r) continue;
      rows.push({
        rider_id: riderId,
        rider_name: r.name,
        phone: r.phone,
        delivered: s.delivered,
        collected: s.collected,
        assigned: s.assigned,
      });
    }
    return rows.sort((a, b) => b.delivered - a.delivered);
  } catch (err) {
    console.warn("riderPerformanceInRange skipped:", (err as Error).message);
    return [];
  }
}

export type Granularity = "day" | "week" | "month";
export type PeriodRow = {
  /** Stable key & display label for the period. */
  key: string;
  label: string;
  /** Inclusive ISO bounds for the period (used for drill-into-range clicks). */
  from: string;
  to: string;
  orders: number;
  campaigns: number;
  revenue: number;
  collected: number;
  outstanding: number;
};

/**
 * Roll up daily sales into Day / Week (ISO week, Mon-Sun) / Month buckets,
 * joined with payments collected in that bucket and outstanding totals.
 * Used by the Sales & Revenue tab's breakdown table.
 */
export async function salesByGranularity(
  from: string,
  to: string,
  granularity: Granularity,
): Promise<PeriodRow[]> {
  try {
    const sb = supabaseAdmin();
    const [ordersRes, paysRes, weeklyRows] = await Promise.all([
      sb
        .from("orders")
        .select("id, menu_id, meal_date, total, payment_status, payment_term_snapshot")
        .gte("meal_date", from)
        .lte("meal_date", to)
        .neq("delivery_status", "canceled"),
      sb
        .from("payments")
        .select("order_id, amount, recorded_at")
        .gte("recorded_at", `${from}T00:00:00+05:30`)
        .lte("recorded_at", `${to}T23:59:59.999+05:30`),
      // For outstanding we still consult payments-against-this-order regardless of date.
      sb
        .from("payments")
        .select("order_id, amount"),
    ]);
    const orders = ((ordersRes.data as unknown) as Array<{
      id: string;
      menu_id: string;
      meal_date: string;
      total: number;
      payment_status: PaymentStatus;
      payment_term_snapshot: "cod" | "weekly" | "prepaid" | "monthly";
    }>) ?? [];
    const collectionsInRange = ((paysRes.data as unknown) as Array<{
      order_id: string | null;
      amount: number;
      recorded_at: string;
    }>) ?? [];
    const allPays = ((weeklyRows.data as unknown) as Array<{
      order_id: string | null;
      amount: number;
    }>) ?? [];

    const paidByOrder = new Map<string, number>();
    for (const p of allPays) {
      if (p.order_id)
        paidByOrder.set(p.order_id, (paidByOrder.get(p.order_id) ?? 0) + Number(p.amount));
    }

    const buckets = new Map<string, PeriodRow>();
    function bucketFor(d: string): { key: string; label: string; from: string; to: string } {
      if (granularity === "day") {
        return { key: d, label: d, from: d, to: d };
      }
      if (granularity === "month") {
        const k = d.slice(0, 7); // YYYY-MM
        const [y, m] = k.split("-").map(Number);
        const first = `${k}-01`;
        const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const last = `${k}-${String(lastDay).padStart(2, "0")}`;
        return { key: k, label: k, from: first, to: last };
      }
      // ISO week (Mon-Sun)
      const [y, m, dd] = d.split("-").map(Number);
      const dt = new Date(Date.UTC(y, m - 1, dd));
      const day = dt.getUTCDay(); // 0 Sun … 6 Sat
      const mondayOffset = day === 0 ? -6 : 1 - day;
      const monday = new Date(dt);
      monday.setUTCDate(dt.getUTCDate() + mondayOffset);
      const sunday = new Date(monday);
      sunday.setUTCDate(monday.getUTCDate() + 6);
      const fromIso = monday.toISOString().slice(0, 10);
      const toIso = sunday.toISOString().slice(0, 10);
      return { key: fromIso, label: `Week of ${fromIso}`, from: fromIso, to: toIso };
    }

    function ensureBucket(d: string): PeriodRow {
      const b = bucketFor(d);
      let row = buckets.get(b.key);
      if (!row) {
        row = {
          key: b.key,
          label: b.label,
          from: b.from,
          to: b.to,
          orders: 0,
          campaigns: 0,
          revenue: 0,
          collected: 0,
          outstanding: 0,
        };
        buckets.set(b.key, row);
      }
      return row;
    }

    const campaignsByBucket = new Map<string, Set<string>>();
    for (const o of orders) {
      const row = ensureBucket(o.meal_date);
      row.orders += 1;
      row.revenue += Number(o.total);
      const cKey = row.key;
      if (!campaignsByBucket.has(cKey)) campaignsByBucket.set(cKey, new Set());
      campaignsByBucket.get(cKey)!.add(o.menu_id);

      // Outstanding: term-based dues minus payments-against-this-order.
      const cash = paidByOrder.get(o.id) ?? 0;
      const isPaid =
        o.payment_status === "paid" ||
        o.payment_status === "received" ||
        o.payment_status === "handover";
      if (!isPaid) {
        const total = Number(o.total);
        if (
          o.payment_term_snapshot === "cod" ||
          o.payment_term_snapshot === "weekly" ||
          o.payment_term_snapshot === "monthly"
        ) {
          row.outstanding += Math.max(0, total - cash);
        } else if (
          o.payment_term_snapshot === "prepaid" &&
          o.payment_status === "pending"
        ) {
          row.outstanding += Math.max(0, total - cash);
        }
      }
    }

    // Apply distinct-campaign counts.
    for (const [k, set] of campaignsByBucket) {
      const row = buckets.get(k);
      if (row) row.campaigns = set.size;
    }

    // Collected = payments recorded in that bucket window. We bucket by
    // recorded_at date so cash collected today shows up in today's row even
    // if the order was placed earlier.
    for (const p of collectionsInRange) {
      const recordedDay = p.recorded_at.slice(0, 10);
      const row = ensureBucket(recordedDay);
      row.collected += Number(p.amount);
    }

    return [...buckets.values()].sort((a, b) => a.from.localeCompare(b.from));
  } catch (err) {
    console.warn("salesByGranularity skipped:", (err as Error).message);
    return [];
  }
}
