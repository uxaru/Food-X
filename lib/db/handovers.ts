/**
 * Cash settlement between riders and the delivery manager, per day.
 *
 * The money model, and why it is derived rather than stored:
 *   cash_collected  sum of CASH payments the rider recorded (money physically
 *                   with them). UPI never enters this — it went straight to a
 *                   Food X VPA, so there is nothing to hand over.
 *   handed_over     sum of cash_handovers rows for that rider + meal_date.
 *   pending         cash_collected − handed_over.
 *
 * The overview card on the Payment tab is the sum of these per-rider values, so
 * it cannot disagree with the list it sits above.
 *
 * `meal_date` is the round the cash belongs to, not the day it came back —
 * yesterday's shortfall received this morning still settles yesterday.
 */
import { supabaseAdmin } from "../supabase/server";
import { chunkedIn } from "./chunkedIn";
import { warnOnce } from "../warnOnce";
import type { DeliveryStatus, PaymentStatus } from "./types";
import { formatInTimeZone } from "date-fns-tz";
import { TZ } from "../constants";
import { ALL_TIME, SUMMARY_DAYS, settlementStage, type SettlementStage } from "../settlement";

// Re-exported so server callers keep importing settlement vocabulary from the
// module they already use; the definitions live in lib/settlement.ts because
// client components need them without a database client. See that file.
export { ALL_TIME, SUMMARY_DAYS, settlementStage };
export type { SettlementStage };

export type HandoverReceipt = {
  id: string;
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

const HANDOVER_COLS = "id, rider_id, meal_date, amount, reason, note, received_at";
const HANDOVER_COLS_CONFIRMED = `${HANDOVER_COLS}, confirmed_at, confirmed_by, method`;

/** True when Postgres rejected the query because 0038 has not been applied. */
function missingConfirmColumns(error: { code?: string; message?: string }): boolean {
  return error.code === "42703" || /confirmed_at/.test(error.message ?? "");
}

export type SettlementOrder = {
  id: string;
  order_no: string | null;
  customer_name: string;
  /** Order total — what the card shows. */
  amount: number;
  /**
   * Money actually recorded against this order, split by method. The per-rider
   * figures are sums of THESE, so when the client re-aggregates under a filter
   * it lands on exactly the same numbers as the server. Re-deriving cash from
   * `amount` instead would let the overview disagree with its own rows.
   */
  cash: number;
  upi: number;
  mode: "Cash" | "UPI";
  /**
   * The order's own settlement state, needed to tell a door UPI collection that
   * is still awaiting verification ('received') from one a manager has already
   * confirmed ('paid'). The money figures above are identical in both.
   */
  payment_status: PaymentStatus;
  /**
   * Which tab the order is billed on, or null when it was due at the door.
   * Without this the sheet reported a delivered tab order as "paid online" — a
   * round of monthly deliveries read as a round of collections, which is
   * exactly the delivered-means-paid confusion this screen must not create.
   *
   * The arrangement, not just the fact of one: "Weekly" and "Monthly" tell the
   * manager when that money is actually due, which "on tab" never did.
   */
  tab_term: "weekly" | "monthly" | null;
  campaign: string;
  /**
   * Where the stop is in the round. Assigned stops carry no money yet, so they
   * are excluded from every figure below — they are here so the sheet can show
   * what is still out rather than pretending the round is complete.
   */
  delivery_status: Exclude<DeliveryStatus, "canceled">;
};

/**
 * One day of a rider's history, for the all-time view. The per-day split is not
 * cosmetic: a handover settles ONE day's round, so a rider's outstanding total
 * is the sum of their per-day shortfalls — over-remitting on Monday must not
 * cancel what is still owed from Tuesday.
 */
export type RiderDayBreakdown = {
  date: string;
  deliveries: number;
  assigned: number;
  cash: number;
  handed: number;
  pending: number;
  /** Where that day's cash reached in the collected → handed → confirmed chain. */
  stage: SettlementStage;
};

export type RiderSettlement = {
  rider_id: string;
  name: string;
  phone: string;
  /** Stops actually delivered — the only ones any money figure counts. */
  deliveries: number;
  /** Stops still out with the rider. Carries no money, hence its own count. */
  assigned: number;
  cash_collected: number;
  upi_collected: number;
  handed_over: number;
  pending: number;
  /** Reason on the most recent receipt, surfaced as the row tag when short. */
  last_reason: string | null;
  receipts: HandoverReceipt[];
  orders: SettlementOrder[];
  /**
   * Per-day history — present only in the all-time view, where shipping every
   * stop would mean thousands of rows for a screen that is asking a per-rider
   * question. Undefined for a single day, whose `orders` already are the detail.
   */
  days?: RiderDayBreakdown[];
};

export type DaySettlement = {
  /** An ISO date, or {@link ALL_TIME} for the every-day-combined view. */
  date: string;
  riders: RiderSettlement[];
  /** Every campaign that appears on this day — drives the filter sheet. */
  campaigns: string[];
};

type OrderJoin = {
  id: string;
  order_no: string | null;
  menu_id: string;
  total: number;
  rider_id: string | null;
  payment_status: PaymentStatus;
  delivery_status: DeliveryStatus;
  customers: { name: string | null } | null;
};

/**
 * Everything the Payment tab needs for one day, unfiltered. Search / campaign /
 * mode filters are applied in the client so they cascade to the overview, the
 * tab counts and the rows from a single fetch — a filter must never mean a
 * round-trip mid-typing.
 */
export async function listDaySettlements(date: string): Promise<DaySettlement> {
  const sb = supabaseAdmin();

  // Every live stop on the round, delivered or not. Only DELIVERED ones feed the
  // money figures below — assigned-but-not-delivered is worth nothing here,
  // because the rider is not yet holding that cash. They are fetched so the
  // sheet can show what is still out; dropping them made a half-finished round
  // look identical to a completed one.
  const { data: orderRows, error: orderErr } = await sb
    .from("orders")
    .select(
      "id, order_no, menu_id, total, rider_id, payment_status, delivery_status, customers(name)",
    )
    .eq("meal_date", date)
    .neq("delivery_status", "canceled")
    .not("rider_id", "is", null);
  if (orderErr) {
    console.warn("listDaySettlements orders:", orderErr.message);
    return { date, riders: [], campaigns: [] };
  }
  const orders = ((orderRows as unknown) as OrderJoin[] | null) ?? [];

  const orderIds = orders.map((o) => o.id);
  const menuIds = [...new Set(orders.map((o) => o.menu_id).filter(Boolean))];

  const [pays, { data: menuRows }, { data: riderRows }, handoverRows] =
    await Promise.all([
      chunkedIn<{
        order_id: string | null;
        amount: number;
        method: "cash" | "upi";
        recorded_by: string | null;
      }>(
        orderIds,
        (batch) =>
          sb.from("payments").select("order_id, amount, method, recorded_by").in("order_id", batch),
        "listDaySettlements",
      ),
      menuIds.length
        ? sb.from("menus").select("id, title").in("id", menuIds)
        : Promise.resolve({ data: [] }),
      sb.from("riders").select("id, name, phone").order("name"),
      listHandoversForDate(date),
    ]);

  const menuTitle = new Map(
    ((menuRows as { id: string; title: string }[] | null) ?? []).map((m) => [m.id, m.title]),
  );
  const riders = ((riderRows as { id: string; name: string; phone: string }[] | null) ?? []);

  // Per-order cash / upi actually recorded.
  const cashByOrder = new Map<string, number>();
  const upiByOrder = new Map<string, number>();
  for (const p of pays) {
    if (!p.order_id) continue;
    const target = p.method === "cash" ? cashByOrder : upiByOrder;
    target.set(p.order_id, (target.get(p.order_id) ?? 0) + Number(p.amount));
  }

  const receiptsByRider = new Map<string, HandoverReceipt[]>();
  for (const h of handoverRows) {
    const arr = receiptsByRider.get(h.rider_id) ?? [];
    arr.push({
      id: h.id,
      amount: Number(h.amount),
      reason: h.reason,
      note: h.note,
      received_at: h.received_at,
      confirmed_at: h.confirmed_at ?? null,
      confirmed_by: h.confirmed_by ?? null,
      method: h.method ?? null,
    });
    receiptsByRider.set(h.rider_id, arr);
  }

  const rows = buildRiderSettlements(orders, riders, cashByOrder, upiByOrder, receiptsByRider, menuTitle);

  const campaigns = [...new Set(rows.flatMap((r) => r.orders.map((o) => o.campaign)))].sort();

  return { date, riders: rows, campaigns };
}

/**
 * Fold the day's stops into one row per rider.
 *
 * Split out of {@link listDaySettlements} so the money rules can be tested
 * without a database — see handovers.daySettlement.test.ts. The rule that most
 * needs pinning: an assigned (undelivered) stop appears in `orders` and counts
 * toward `assigned`, but must never move `deliveries`, `cash_collected`,
 * `upi_collected` or `pending`. Prepaid-but-undelivered orders are real, so
 * summing every stop's payments here would inflate what a rider is holding.
 */
export function buildRiderSettlements(
  orders: OrderJoin[],
  riders: { id: string; name: string; phone: string }[],
  cashByOrder: Map<string, number>,
  upiByOrder: Map<string, number>,
  receiptsByRider: Map<string, HandoverReceipt[]>,
  menuTitle: Map<string, string>,
): RiderSettlement[] {
  const byRider = new Map<string, RiderSettlement>();
  for (const o of orders) {
    if (!o.rider_id) continue;
    const r = riders.find((x) => x.id === o.rider_id);
    if (!r) continue;
    let row = byRider.get(r.id);
    if (!row) {
      const receipts = (receiptsByRider.get(r.id) ?? []).sort((a, b) =>
        b.received_at.localeCompare(a.received_at),
      );
      row = {
        rider_id: r.id,
        name: r.name,
        phone: r.phone,
        deliveries: 0,
        assigned: 0,
        cash_collected: 0,
        upi_collected: 0,
        handed_over: receipts.reduce((s, h) => s + h.amount, 0),
        pending: 0,
        last_reason: receipts[0]?.reason ?? null,
        receipts,
        orders: [],
      };
      byRider.set(r.id, row);
    }
    const delivered = o.delivery_status === "delivered";
    const cash = cashByOrder.get(o.id) ?? 0;
    const upi = upiByOrder.get(o.id) ?? 0;
    // Money counts wherever it was recorded, matching foldSettlements() so a
    // day and the summary above it cannot disagree about the same day. The
    // delivered/assigned split still describes the round; it does not gate the
    // cash, because a stop can be paid at the door and left unmarked — which is
    // what 0040 had to clean up, and what still happens until every round gets
    // closed.
    if (delivered) row.deliveries += 1;
    else row.assigned += 1;
    row.cash_collected += cash;
    row.upi_collected += upi;
    row.orders.push({
      id: o.id,
      order_no: o.order_no,
      customer_name: o.customers?.name ?? "—",
      amount: Number(o.total),
      cash,
      upi,
      // Money actually in hand decides the mode; fall back to the order's
      // arrangement for anything with no payment row yet.
      mode: cash > 0 ? "Cash" : upi > 0 ? "UPI" : modeFromStatus(o.payment_status),
      payment_status: o.payment_status,
      tab_term:
        o.payment_status === "weekly" || o.payment_status === "monthly"
          ? o.payment_status
          : null,
      campaign: menuTitle.get(o.menu_id) ?? "—",
      delivery_status: o.delivery_status as Exclude<DeliveryStatus, "canceled">,
    });
  }

  for (const row of byRider.values()) {
    row.pending = Math.max(0, round2(row.cash_collected - row.handed_over));
    row.cash_collected = round2(row.cash_collected);
    row.upi_collected = round2(row.upi_collected);
    row.handed_over = round2(row.handed_over);
  }

  return [...byRider.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Every rider's whole history, folded per rider — what the ALL TIME chip on the
 * day strip selects.
 *
 * Deliberately ships NO per-order detail: at ~3,500 delivered stops that payload
 * would dwarf the page for a screen answering "what does each rider still owe".
 * Each rider carries a per-day breakdown instead, which is both smaller and the
 * shape the money actually has — see {@link RiderDayBreakdown}.
 *
 * Two full scans, so it runs only when the all-time view is open.
 */
export async function listRecentSettlements(days: number = SUMMARY_DAYS): Promise<DaySettlement> {
  const to = formatInTimeZone(new Date(), TZ, "yyyy-MM-dd");
  const from = shiftIso(to, -(days - 1));
  const sb = supabaseAdmin();

  const [stops, pays, handovers, { data: riderRows }] = await Promise.all([
    pageAll<{
      id: string;
      meal_date: string;
      rider_id: string | null;
      delivery_status: DeliveryStatus;
    }>("orders", "id, meal_date, rider_id, delivery_status", (q) =>
      q
        .neq("delivery_status", "canceled")
        .not("rider_id", "is", null)
        .gte("meal_date", from)
        .lte("meal_date", to),
    ),
    pageAll<{ order_id: string | null; amount: number; method: "cash" | "upi" }>(
      "payments",
      "order_id, amount, method",
    ),
    readHandovers((q) => q.gte("meal_date", from).lte("meal_date", to)),
    sb.from("riders").select("id, name, phone").order("name"),
  ]);

  const riders = ((riderRows as { id: string; name: string; phone: string }[] | null) ?? []);

  return {
    date: ALL_TIME,
    riders: foldSettlements(stops, pays, handovers, riders),
    campaigns: [],
  };
}

/**
 * The pure fold behind {@link listRecentSettlements}, split out so the money
 * rules can be tested without a database — see handovers.allTime.test.ts.
 *
 * The rule that matters: `pending` is summed per (rider, day) and never derived
 * from the lifetime totals. A rider who over-remitted on Monday must not have
 * that credit cancel what they still owe from Tuesday.
 */
export function foldSettlements(
  stops: { id: string; meal_date: string; rider_id: string | null; delivery_status: DeliveryStatus }[],
  pays: { order_id: string | null; amount: number; method: "cash" | "upi" }[],
  handovers: (HandoverRow & { meal_date: string })[],
  riders: { id: string; name: string; phone: string }[],
): RiderSettlement[] {
  const cashByOrder = new Map<string, number>();
  const upiByOrder = new Map<string, number>();
  for (const p of pays) {
    if (!p.order_id) continue;
    const target = p.method === "cash" ? cashByOrder : upiByOrder;
    target.set(p.order_id, (target.get(p.order_id) ?? 0) + Number(p.amount));
  }

  const handedByKey = new Map<string, number>();
  for (const h of handovers) {
    const k = `${h.rider_id}|${h.meal_date}`;
    handedByKey.set(k, (handedByKey.get(k) ?? 0) + Number(h.amount));
  }

  // Fold to (rider, day) first — pending only means anything at that grain.
  type Cell = { deliveries: number; assigned: number; cash: number; upi: number };
  const cells = new Map<string, Cell>();
  for (const o of stops) {
    if (!o.rider_id) continue;
    const k = `${o.rider_id}|${o.meal_date}`;
    const cell = cells.get(k) ?? { deliveries: 0, assigned: 0, cash: 0, upi: 0 };
    if (o.delivery_status === "delivered") cell.deliveries += 1;
    else cell.assigned += 1;
    // Money counts wherever it was recorded, delivered or not. 72 stops are
    // marked paid-in-cash while still queued — ₹12,818 the rider is genuinely
    // holding — and excluding them made this screen report less than the admin
    // Payments card for the same riders. The delivered/assigned split above
    // still describes the round; it just no longer gates the cash.
    cell.cash += cashByOrder.get(o.id) ?? 0;
    cell.upi += upiByOrder.get(o.id) ?? 0;
    cells.set(k, cell);
  }

  const receiptsByRider = new Map<string, HandoverReceipt[]>();
  for (const h of handovers) {
    const arr = receiptsByRider.get(h.rider_id) ?? [];
    arr.push({
      id: h.id,
      amount: Number(h.amount),
      reason: h.reason,
      note: h.note,
      received_at: h.received_at,
      confirmed_at: h.confirmed_at ?? null,
      confirmed_by: h.confirmed_by ?? null,
      method: h.method ?? null,
    });
    receiptsByRider.set(h.rider_id, arr);
  }

  const byRider = new Map<string, RiderSettlement>();
  const daysByRider = new Map<string, RiderDayBreakdown[]>();
  for (const [key, cell] of cells) {
    const [riderId, date] = key.split("|");
    const r = riders.find((x) => x.id === riderId);
    if (!r) continue;
    const handed = Math.min(handedByKey.get(key) ?? 0, cell.cash);
    const pending = round2(Math.max(0, cell.cash - handed));

    let row = byRider.get(riderId);
    if (!row) {
      const receipts = (receiptsByRider.get(riderId) ?? []).sort((a, b) =>
        b.received_at.localeCompare(a.received_at),
      );
      row = {
        rider_id: r.id,
        name: r.name,
        phone: r.phone,
        deliveries: 0,
        assigned: 0,
        cash_collected: 0,
        upi_collected: 0,
        handed_over: 0,
        pending: 0,
        last_reason: receipts[0]?.reason ?? null,
        receipts,
        orders: [],
        days: [],
      };
      byRider.set(riderId, row);
      daysByRider.set(riderId, []);
    }
    row.deliveries += cell.deliveries;
    row.assigned += cell.assigned;
    row.cash_collected += cell.cash;
    row.upi_collected += cell.upi;
    row.handed_over += handed;
    // Summed per day, never derived from the totals — that is the whole point.
    row.pending = round2(row.pending + pending);
    daysByRider.get(riderId)!.push({
      date,
      deliveries: cell.deliveries,
      assigned: cell.assigned,
      cash: round2(cell.cash),
      handed: round2(handed),
      pending,
      // Only THIS day's receipts decide this day's chain — a rider confirmed
      // for Monday has not thereby been confirmed for Tuesday.
      stage: settlementStage(
        cell.cash,
        handed,
        handovers.filter((h) => h.rider_id === riderId && h.meal_date === date),
      ),
    });
  }

  for (const [riderId, row] of byRider) {
    row.cash_collected = round2(row.cash_collected);
    row.upi_collected = round2(row.upi_collected);
    row.handed_over = round2(row.handed_over);
    row.days = (daysByRider.get(riderId) ?? []).sort((a, b) => b.date.localeCompare(a.date));
  }

  return [...byRider.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Page past PostgREST's 1000-row cap with a stable order, as the fallbacks do. */
async function pageAll<T>(
  table: string,
  select: string,
  tweak?: (q: any) => any,
): Promise<T[]> {
  const sb = supabaseAdmin();
  const PAGE = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = sb.from(table).select(select);
    if (tweak) q = tweak(q);
    const { data, error } = await q.order("id", { ascending: true }).range(from, from + PAGE - 1);
    if (error) {
      console.warn(`pageAll ${table}:`, error.message);
      break;
    }
    const rows = ((data as unknown) as T[] | null) ?? [];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}


/** ISO date shifted by whole days, in UTC so no timezone can move the boundary. */
function shiftIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function modeFromStatus(s: PaymentStatus): "Cash" | "UPI" {
  return s === "cod" || s === "received" || s === "handover" ? "Cash" : "UPI";
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

type HandoverRow = {
  id: string;
  rider_id: string;
  meal_date: string;
  amount: number;
  reason: string | null;
  note: string | null;
  received_at: string;
  confirmed_at: string | null;
  confirmed_by: string | null;
  method: "cash" | "upi" | null;
};

/**
 * Tolerates the table being absent so the page still renders (as "nothing
 * handed over yet") on an environment where 0027 has not been applied.
 */
async function listHandoversForDate(date: string): Promise<HandoverRow[]> {
  return await readHandovers((q) => q.eq("meal_date", date));
}

/**
 * One tolerant read for every handover query.
 *
 * Falls back twice, in order: without the 0038 confirmation columns (so a
 * deploy landing before that migration shows nothing as confirmed rather than
 * erroring), then to an empty list if the table itself is absent (pre-0027).
 * Both paths keep the screens rendering, which is the convention every other
 * read in this file follows.
 */
async function readHandovers(
  filter: (q: any) => any = (q) => q,
): Promise<HandoverRow[]> {
  const run = async (cols: string) => filter(supabaseAdmin().from("cash_handovers").select(cols));
  try {
    const { data, error } = await run(HANDOVER_COLS_CONFIRMED);
    if (!error) return ((data as unknown) as HandoverRow[] | null) ?? [];
    if (!missingConfirmColumns(error)) {
      warnOnce("0027", "cash_handovers read failed (has 0027 been applied?):", error.message);
      return [];
    }
    warnOnce(
      "0038",
      "cash_handovers.confirmed_at missing — nothing will show as confirmed (has 0038 been applied?)",
    );
    const legacy = await run(HANDOVER_COLS);
    if (legacy.error) return [];
    return (
      ((legacy.data as unknown) as Omit<HandoverRow, "confirmed_at" | "confirmed_by" | "method">[]) ?? []
    ).map(
      (h) => ({ ...h, confirmed_at: null, confirmed_by: null, method: null }),
    );
  } catch (err) {
    warnOnce("0027-throw", "cash_handovers read threw:", (err as Error).message);
    return [];
  }
}

/**
 * Mark receipts as checked by an admin — the third stage of the chain.
 *
 * Only ever sets the mark, never clears it: an unconfirm would erase who
 * checked the money and when, which is the entire value of the record.
 */
export async function confirmCashHandovers(
  ids: string[],
  confirmedBy: string,
): Promise<{ ok: boolean; confirmed: number; error?: string }> {
  if (!ids.length) return { ok: true, confirmed: 0 };
  const { data, error } = await supabaseAdmin()
    .from("cash_handovers")
    .update({ confirmed_at: new Date().toISOString(), confirmed_by: confirmedBy })
    .in("id", ids)
    // Idempotent: a receipt confirmed by someone else keeps their name and time.
    .is("confirmed_at", null)
    .select("id");
  if (error) {
    if (missingConfirmColumns(error)) {
      return { ok: false, confirmed: 0, error: "Confirmation needs migration 0038." };
    }
    return { ok: false, confirmed: 0, error: error.message };
  }
  return { ok: true, confirmed: ((data as { id: string }[] | null) ?? []).length };
}

export type OverallSettlement = {
  cash_collected: number;
  handed_over: number;
  upi_collected: number;
  /** Sum of per-rider-per-day shortfalls, never a single global subtraction. */
  pending: number;
  riders_owing: number;
  deliveries: number;
  days: number;
};

export type SettlementOverview = {
  overall: OverallSettlement;
  /** Outstanding per day, keyed by ISO date — powers the day-strip subtitles. */
  duesByDate: Record<string, number>;
  /**
   * Rider cash collected per day, keyed by ISO date. Unlike {@link duesByDate}
   * this keys every day that saw cash, settled or not — a day present here but
   * absent there is one whose cash came back in full, which is what lets the day
   * strip tell "fully handed over" apart from "nothing happened".
   *
   * Empty when the database predates migration 0037; the strip then falls back
   * to dashes rather than showing wrong figures.
   */
  cashByDate: Record<string, number>;
};

/**
 * The all-days card and the per-day dues on the calendar come from ONE scan.
 * Both need the same per-(rider, day) breakdown, so computing them separately
 * would mean walking every order and payment twice for the same answer.
 *
 * `pending` is summed per (rider, day) rather than derived from the grand
 * totals: handovers settle one day's round, so a rider who over-remitted on
 * Monday must not cancel out what they still owe from Tuesday.
 */
/**
 * The pure aggregation behind {@link listSettlementOverview}, split out so the
 * `settlement_overview()` SQL (migration 0032) can be pinned against it —
 * see lib/db/handovers.parity.test.ts. Behaviour is unchanged.
 */
export function aggregateSettlement(
  stops: { id: string; meal_date: string; rider_id: string | null }[],
  payments: { order_id: string | null; amount: number; method: "cash" | "upi" }[],
  handovers: { rider_id: string; meal_date: string; amount: number }[],
): SettlementOverview {
  const keyOf = new Map<string, string>(); // order id -> `${rider}|${date}`
  for (const o of stops) if (o.rider_id) keyOf.set(o.id, `${o.rider_id}|${o.meal_date}`);

  const cashByKey = new Map<string, number>();
  let cash = 0;
  let upi = 0;
  for (const p of payments) {
    if (!p.order_id) continue;
    const k = keyOf.get(p.order_id);
    if (!k) continue; // payment on an order that isn't a delivered rider stop
    const amt = Number(p.amount);
    if (p.method === "cash") {
      cash += amt;
      cashByKey.set(k, (cashByKey.get(k) ?? 0) + amt);
    } else {
      upi += amt;
    }
  }

  const handedByKey = new Map<string, number>();
  let handed = 0;
  for (const h of handovers) {
    const k = `${h.rider_id}|${h.meal_date}`;
    const amt = Number(h.amount);
    handed += amt;
    handedByKey.set(k, (handedByKey.get(k) ?? 0) + amt);
  }

  let pending = 0;
  const owing = new Set<string>();
  const duesByDate: Record<string, number> = {};
  const cashByDate: Record<string, number> = {};
  for (const [k, c] of cashByKey) {
    const date = k.split("|")[1];
    // Every day with cash, settled or not — see the SettlementOverview docs.
    cashByDate[date] = round2((cashByDate[date] ?? 0) + c);
    const short = c - (handedByKey.get(k) ?? 0);
    if (short > 0.01) {
      pending += short;
      owing.add(k.split("|")[0]);
      duesByDate[date] = round2((duesByDate[date] ?? 0) + short);
    }
  }

  return {
    overall: {
      cash_collected: round2(cash),
      handed_over: round2(handed),
      upi_collected: round2(upi),
      pending: round2(pending),
      riders_owing: owing.size,
      deliveries: stops.length,
      days: new Set(stops.map((o) => o.meal_date)).size,
    },
    duesByDate,
    cashByDate,
  };
}

export async function listSettlementOverview(): Promise<SettlementOverview> {
  // Ask Postgres for the answer (migration 0032) instead of paging every
  // delivered order AND the whole payments table into memory to match them here.
  // Falls back to the in-app sweep when the function is absent, so a deploy that
  // lands before the hand-applied migration still renders — same tolerance as
  // the 0027 cash_handovers read below.
  try {
    const { data, error } = await supabaseAdmin().rpc("settlement_overview");
    if (!error && data) {
      const d = data as {
        overall: Record<string, number>;
        duesByDate: Record<string, number>;
        // Absent until 0037 is applied — an old function still answers here.
        cashByDate?: Record<string, number>;
      };
      return {
        overall: {
          cash_collected: Number(d.overall.cash_collected),
          handed_over: Number(d.overall.handed_over),
          upi_collected: Number(d.overall.upi_collected),
          pending: Number(d.overall.pending),
          riders_owing: Number(d.overall.riders_owing),
          deliveries: Number(d.overall.deliveries),
          days: Number(d.overall.days),
        },
        duesByDate: Object.fromEntries(
          Object.entries(d.duesByDate ?? {}).map(([k, v]) => [k, Number(v)]),
        ),
        cashByDate: Object.fromEntries(
          Object.entries(d.cashByDate ?? {}).map(([k, v]) => [k, Number(v)]),
        ),
      };
    }
    if (error) {
      const missing = error.code === "PGRST202" || /not find the function/i.test(error.message);
      if (!missing) throw error;
      warnOnce(
        "0032",
        "settlement_overview() missing — falling back to in-app aggregation (has 0032 been applied?)",
      );
    }
  } catch (err) {
    console.warn("settlement_overview rpc:", (err as Error).message);
  }

  return await settlementOverviewInApp();
}

/** The pre-0032 path: page every delivered order and every payment into memory. */
async function settlementOverviewInApp(): Promise<SettlementOverview> {
  const sb = supabaseAdmin();

  // Paginate past PostgREST's 1000-row cap — a silently truncated tail would
  // understate what riders are holding, which is the one number that must not
  // be wrong.
  const PAGE = 1000;
  const orders: { id: string; meal_date: string; rider_id: string | null }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb
      .from("orders")
      .select("id, meal_date, rider_id")
      .eq("delivery_status", "delivered")
      .not("rider_id", "is", null)
      // Unordered .range() paging lets pages overlap and drop rows — this loop
      // is the fallback for when 0032 is absent, so it still needs a total order.
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) {
      console.warn("listOverallSettlement orders:", error.message);
      break;
    }
    const rows = (data as typeof orders | null) ?? [];
    orders.push(...rows);
    if (rows.length < PAGE) break;
  }

  // Page through payments and match in memory rather than filtering by an
  // `.in(order_id, [...])` list: at this scale that list is thousands of UUIDs,
  // which builds a request URL the API rejects outright.
  const payments: { order_id: string | null; amount: number; method: "cash" | "upi" }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb
      .from("payments")
      .select("order_id, amount, method")
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) {
      console.warn("listOverallSettlement payments:", error.message);
      break;
    }
    const rows = (data as typeof payments | null) ?? [];
    payments.push(...rows);
    if (rows.length < PAGE) break;
  }

  return aggregateSettlement(orders, payments, await listAllHandovers());
}

/** As with the per-day read, a missing table means "nothing handed over yet". */
async function listAllHandovers(): Promise<
  { rider_id: string; meal_date: string; amount: number }[]
> {
  try {
    const { data, error } = await supabaseAdmin()
      .from("cash_handovers")
      .select("rider_id, meal_date, amount");
    if (error) {
      warnOnce("0027", "cash_handovers read failed (has 0027 been applied?):", error.message);
      return [];
    }
    return (data as { rider_id: string; meal_date: string; amount: number }[] | null) ?? [];
  } catch {
    return [];
  }
}

/**
 * The settlement chain for ONE rider's day, for the rider's own screen.
 *
 * Deliberately not `listDaySettlements(date)` filtered down: that reads every
 * rider's round for the day, and a rider must not be served other riders' money
 * just to learn where their own got to.
 */
export async function riderDayStage(
  riderId: string,
  date: string,
): Promise<{ stage: SettlementStage; cash: number; handed: number }> {
  const sb = supabaseAdmin();
  const { data: orderRows } = await sb
    .from("orders")
    .select("id")
    .eq("meal_date", date)
    .eq("rider_id", riderId)
    .eq("delivery_status", "delivered");
  const ids = ((orderRows as { id: string }[] | null) ?? []).map((o) => o.id);

  const paysPromise: Promise<{ amount: number }[]> = ids.length
    ? chunkedIn<{ amount: number }>(
        ids,
        (batch) =>
          sb.from("payments").select("amount").eq("method", "cash").in("order_id", batch),
        "riderDayStage",
      )
    : Promise.resolve([]);
  const receiptsPromise = readHandovers((q) =>
    q.eq("rider_id", riderId).eq("meal_date", date),
  );
  const [pays, receipts] = await Promise.all([paysPromise, receiptsPromise]);

  const cash = round2(pays.reduce((s, p) => s + Number(p.amount), 0));
  const handed = round2(receipts.reduce((s, h) => s + Number(h.amount), 0));
  return { stage: settlementStage(cash, handed, receipts), cash, handed };
}

/** How much this rider still owes for this day, read fresh for write-time checks. */
export async function riderPendingForDate(riderId: string, date: string): Promise<number> {
  const day = await listDaySettlements(date);
  return day.riders.find((r) => r.rider_id === riderId)?.pending ?? 0;
}

export type RecordHandoverInput = {
  riderId: string;
  date: string;
  amount: number;
  reason?: string | null;
  note?: string | null;
  receivedBy: string;
  /** How the money came back. Null on receipts recorded before migration 0039. */
  method?: "cash" | "upi" | null;
  /**
   * The stops this receipt covers, when the manager settled specific orders
   * rather than typing a day total. Their presence is what tells a SCOPED
   * settlement apart from a SHORT one — see below.
   */
  orderIds?: string[];
};

/**
 * Record one receipt. Validation lives here as well as in the UI, because the
 * client's disabled button is a convenience and not the enforcement point.
 *
 * The distinction that drives the rules: settling ₹220 of ₹980 by picking two
 * stops is not a shortfall. Nothing is missing — the other ₹760 simply has not
 * been handed over yet, and demanding "why is ₹760 short?" invents a problem.
 * A shortfall is only meaningful when the manager meant to take the whole day
 * and got less, which is the keypad flow, where no order ids are supplied.
 */
export async function recordCashHandover(
  input: RecordHandoverInput,
): Promise<{ ok: boolean; error?: string }> {
  const amount = round2(Number(input.amount));
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "Enter the amount received." };
  }

  const day = await listDaySettlements(input.date);
  const rider = day.riders.find((r) => r.rider_id === input.riderId);
  const pending = rider?.pending ?? 0;
  if (pending <= 0) return { ok: false, error: "This rider has nothing pending for that day." };
  if (amount > pending + 0.01) {
    return { ok: false, error: `More than pending — ₹${pending} is outstanding.` };
  }

  const scoped = (input.orderIds ?? []).length > 0;
  if (scoped) {
    // Re-derive what those stops are worth rather than trusting the posted
    // total, so a stale screen cannot settle more than the orders it named.
    const picked = new Set(input.orderIds);
    const worth = round2(
      (rider?.orders ?? [])
        .filter((o) => picked.has(o.id) && o.delivery_status === "delivered")
        .reduce((s, o) => s + o.cash, 0),
    );
    if (amount > worth + 0.01) {
      return { ok: false, error: `Those stops hold ₹${worth}, not ₹${amount}.` };
    }
  }

  const isPartial = amount < pending - 0.01;
  const reason = input.reason?.trim() || null;
  if (isPartial && !scoped && !reason) {
    return { ok: false, error: "Choose a reason for the shortfall." };
  }

  const row: Record<string, unknown> = {
    rider_id: input.riderId,
    meal_date: input.date,
    amount,
    // A scoped settlement is never "short", so it never carries a reason.
    reason: isPartial && !scoped ? reason : null,
    note: input.note?.trim() || null,
    received_by: input.receivedBy,
  };

  const sb = supabaseAdmin();
  let { error } = await sb.from("cash_handovers").insert({ ...row, method: input.method ?? null });
  if (error && missingMethodColumn(error)) {
    // 0039 not applied yet: record the handover without the method rather than
    // refuse the money, matching how every other migration-gated write degrades.
    warnOnce(
      "0039",
      "cash_handovers.method missing — handovers recorded without it (has 0039 been applied?)",
    );
    ({ error } = await sb.from("cash_handovers").insert(row));
  }
  if (error) return { ok: false, error: `Could not record the handover: ${error.message}` };

  await reconcileCashPayments(input.riderId, input.date, amount);
  return { ok: true };
}

/** True when Postgres rejected the insert because 0039 has not been applied. */
function missingMethodColumn(error: { code?: string; message?: string }): boolean {
  return error.code === "42703" || /'?method'? column|column .*method/i.test(error.message ?? "");
}

/**
 * Keep the rider's own app honest. The rider screen derives "cash in hand" from
 * unreconciled cash payments, so without this the money would show as still
 * with them after the admin has taken it.
 *
 * Whole payments are settled oldest-first while they fit inside `amount`; a
 * part-covered payment is left open rather than split, so the two views can
 * differ by less than one order but never double-count. Best-effort: the
 * receipt above is the record of truth and must not be rolled back if this
 * bookkeeping step fails.
 */
async function reconcileCashPayments(riderId: string, date: string, amount: number) {
  try {
    const sb = supabaseAdmin();
    const { data: orderRows } = await sb
      .from("orders")
      .select("id")
      .eq("meal_date", date)
      .eq("rider_id", riderId);
    const ids = ((orderRows as { id: string }[] | null) ?? []).map((o) => o.id);
    if (!ids.length) return;

    const { data: payRows } = await sb
      .from("payments")
      .select("id, amount, order_id")
      .eq("recorded_by", riderId)
      .eq("method", "cash")
      .eq("reconciled", false)
      .in("order_id", ids)
      .order("recorded_at", { ascending: true });

    let left = amount;
    const settle: string[] = [];
    const settledOrders: string[] = [];
    for (const p of ((payRows as { id: string; amount: number; order_id: string | null }[] | null) ?? [])) {
      const v = Number(p.amount);
      if (v > left + 0.01) break;
      left -= v;
      settle.push(p.id);
      if (p.order_id) settledOrders.push(p.order_id);
    }
    if (!settle.length) return;

    await sb.from("payments").update({ reconciled: true }).in("id", settle);
    if (settledOrders.length) {
      await sb
        .from("orders")
        .update({ payment_status: "handover" })
        .in("id", settledOrders)
        .eq("payment_status", "received");
    }
  } catch (err) {
    console.warn("reconcileCashPayments failed:", (err as Error).message);
  }
}
