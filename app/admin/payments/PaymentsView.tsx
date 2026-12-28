"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, Check, Download, Filter, Package, Phone, Search } from "lucide-react";
import { rupee } from "@/lib/format";
import { SHORTFALL_REASONS } from "@/lib/handoverReasons";
import { settlementStage } from "@/lib/settlement";
import { lastClosedCycleEnd } from "@/lib/billing/cycle";
import { buildStatement } from "@/lib/billing/statement";
import { SettlementStages } from "@/components/SettlementStages";
import { Sheet } from "@/components/ui/BottomSheet";
import type {
  CampaignCard,
  DriverRow,
  HandoverRow,
  PayMode,
  PaymentOrder,
  PaymentsPage,
  PaymentsView as ViewData,
} from "@/lib/db/paymentsView";
import { PendingAnnouncer, Spinner } from "../_nav/PendingOverlay";

type Source = "customers" | "drivers" | "revenue";
type Slice = { kind: "all" | "paid" | "unpaid" | "mode" | "type" | "campaign" | "drvcash"; value?: string; title: string };
type Tab = "all" | "paid" | "unpaid";

const MONTHS_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/* ---------- date helpers (all local ISO strings, never toISOString on a local date) ---------- */

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}
function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${DOW[dt.getUTCDay()]}, ${dt.getUTCDate()} ${MONTHS[dt.getUTCMonth()]} ${y}`;
}
function shortDate(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${String(d).padStart(2, "0")} ${MONTHS[m - 1]}`;
}
function shortRupee(n: number): string {
  const v = Math.round(n);
  if (v >= 100000) return `₹${(v / 100000).toFixed(1)}L`;
  if (v >= 1000) return `₹${(v / 1000).toFixed(1)}k`;
  return `₹${v}`;
}
/** Spec: INV-YYYYMMDD-<orderId>, from local date parts, computed once. */
function invoiceNo(o: PaymentOrder): string {
  return `INV-${o.meal_date.replace(/-/g, "")}-${(o.order_no ?? o.id).replace(/[^A-Za-z0-9]/g, "").slice(0, 10)}`;
}

export const ALL_TIME_FROM = "2000-01-01";

/** Presets for the range picker and the Revenue tab's quick switch. */
export const RANGE_PRESETS: {
  label: string;
  short: string;
  sub: string;
  href: (today: string) => string;
}[] = [
  // All-time must now name itself in the URL. The bare path means "last 30 days"
  // — it used to mean all-time, which made every visit read every order ever
  // written (7,991 rows, ~14.5s) whether or not anyone wanted that far back.
  {
    label: "All time",
    short: "All",
    sub: "everything",
    href: () => `/admin/payments?from=${ALL_TIME_FROM}`,
  },
  {
    label: "Today",
    short: "Day",
    sub: "today only",
    href: (t) => `/admin/payments?from=${t}&to=${t}`,
  },
  {
    label: "Last 7 days",
    short: "Week",
    sub: "7 days",
    href: (t) => `/admin/payments?from=${addDays(t, -6)}&to=${t}`,
  },
  {
    label: "Last 30 days",
    short: "Month",
    sub: "30 days",
    href: (t) => `/admin/payments?from=${addDays(t, -29)}&to=${t}`,
  },
];

/**
 * Human label for the active range. Everything on the page quotes this, so the
 * hero, the statement wording and the export scope can never describe different
 * windows.
 */
/** Weekly / monthly subscribers — billed on a cycle rather than per order. */
function isSubscription(row: { orders: PaymentOrder[] }): boolean {
  // Matches the Weekly/Monthly chips, which include a customer if ANY of their
  // orders carries that type — checking only the first order disagreed with them.
  return row.orders.some((o) => o.customer_type === "Weekly" || o.customer_type === "Monthly");
}

/**
 * Billing-arrangement chips. `customer_type` is exhaustively Weekly / Monthly /
 * "Per order", so "Others" is the leftover bucket — everyone who is not on a
 * weekly or monthly cycle. The chip reads "Others" but filters on the stored
 * "Per order" value, which both RPCs and the URL whitelist already accept.
 */
const CTYPE_CHIPS = [
  { label: "All", value: "All" },
  { label: "Weekly", value: "Weekly" },
  { label: "Monthly", value: "Monthly" },
  { label: "Others", value: "Per order" },
] as const;

type TypeCounts = { All: number; Weekly: number; Monthly: number };

/**
 * Others has no count of its own — subtracting the two cycles from the total is
 * exact because the three types partition the set, and it keeps the chip off the
 * SQL contract so no migration is needed to add it.
 */
function ctypeCount(counts: TypeCounts, value: string): number {
  if (value === "Per order") return Math.max(0, counts.All - counts.Weekly - counts.Monthly);
  return counts[value as keyof TypeCounts];
}

/** "Per order" is the stored value; the UI calls that bucket "Others". */
function ctypeLabel(value: string): string {
  return CTYPE_CHIPS.find((c) => c.value === value)?.label ?? value;
}

export function describeRange(from: string, to: string, today: string): string {
  if (from === ALL_TIME_FROM) return "All time";
  if (from === to) return from === today ? "Today" : longDate(from);
  if (to === today && from === addDays(today, -6)) return "Last 7 days";
  if (to === today && from === addDays(today, -29)) return "Last 30 days";
  return `${shortDate(from)} – ${shortDate(to)}`;
}

type ServerFilters = {
  q: string;
  mode: "All" | PayMode;
  campaign: string;
  ctype: string;
  tab: Tab;
};

export function PaymentsView({
  page,
  legacy,
  campaignCards: serverCampaignCards,
  driverRows: serverDriverRows,
  filters,
  source: serverSource,
  groupBy: serverGroupBy,
  pageNo,
  pageSize,
  today,
  from,
  to,
  driverNames,
  canSeeRevenue,
}: {
  /** Server-aggregated page (migration 0035). Null until 0035 is applied. */
  page: PaymentsPage | null;
  /** Pre-0035 shape: the whole window, aggregated here. */
  legacy: ViewData | null;
  campaignCards: CampaignCard[] | null;
  driverRows: DriverRow[] | null;
  filters: ServerFilters;
  source: Source;
  groupBy: "customer" | "campaign";
  pageNo: number;
  pageSize: number;
  today: string;
  from: string;
  to: string;
  driverNames: { id: string; name: string; phone: string }[];
  /** Revenue is full-admin-only — sub-admins get Customers + Drivers. */
  canSeeRevenue: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [navPending, startNav] = useTransition();
  const [rangeSheet, setRangeSheet] = useState(false);

  // Filters are owned by the URL now, because Postgres applies them. Local state
  // mirrors them so typing and toggling stay instant; an effect pushes changes
  // back to the URL, which re-renders the server component with new data.
  const [source, setSourceLocal] = useState<Source>(serverSource);
  const [tab, setTabLocal] = useState<Tab>(filters.tab);
  const [query, setQuery] = useState(filters.q);
  const [campaign, setCampaignLocal] = useState(filters.campaign);
  const [mode, setModeLocal] = useState<"All" | PayMode>(filters.mode);
  const [ctype, setCtypeLocal] = useState(filters.ctype);
  const [groupBy, setGroupByLocal] = useState<"customer" | "campaign">(serverGroupBy);

  /**
   * Push a filter change into the URL. Always resets to page 1: landing on page
   * 4 of a newly-narrowed result set shows an empty table.
   */
  const pushFilters = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "" || v === "All" || v === "all" || v === "customer" || v === "customers") next.delete(k);
      else next.set(k, v);
    }
    next.delete("page");
    startNav(() => router.replace(`/admin/payments?${next.toString()}`, { scroll: false }));
  };

  const setSource = (v: Source) => { setSourceLocal(v); pushFilters({ source: v }); };
  const setTab = (v: Tab) => { setTabLocal(v); pushFilters({ status: v }); };
  const setCampaign = (v: string) => { setCampaignLocal(v); pushFilters({ campaign: v }); };
  const setMode = (v: "All" | PayMode) => { setModeLocal(v); pushFilters({ mode: v }); };
  const setCtype = (v: string) => { setCtypeLocal(v); pushFilters({ ctype: v }); };
  const setGroupBy = (v: "customer" | "campaign") => { setGroupByLocal(v); pushFilters({ group: v }); };

  /**
   * The last search term WE put into the URL.
   *
   * Without it the two effects below fight each other. Typing "Vaidhegi" pushes
   * "Vaid" after the first pause; the server round-trip lands a few keystrokes
   * later with `filters.q === "Vaid"`, and the sync effect — seeing that it
   * differs from the box — helpfully typed it back down to "Vaid". Every pause
   * mid-word snapped the cursor backwards, which is why the box felt like it
   * kept resetting.
   *
   * Remembering what we pushed separates "the URL changed because my own
   * debounce landed" (ignore it, the box is already ahead) from "the URL
   * changed underneath me" (adopt it).
   */
  const pushedQuery = useRef(filters.q);

  /**
   * Whether the caret is in the search box.
   *
   * `pushedQuery` alone is not enough, because it only remembers the LAST term
   * pushed and this page's query is slow enough to have two round-trips in
   * flight at once. Type "Kalyani" and both "Kaly" and "Kalyani" are on the
   * wire; when the older answer lands second it no longer matches, so it was
   * adopted and threw the box back to a word the user had already typed past.
   * That is the search "randomly" filling with different text.
   *
   * There is no ordering guarantee to exploit here, so the rule is ownership
   * instead: while the user is in the box, the box is theirs and nothing from
   * the server may write to it. The URL still wins whenever they are not
   * typing, which is what the back button and post-mutation refreshes need.
   */
  const searchFocused = useRef(false);

  // Search is debounced: one query per pause, not one per keystroke.
  //
  // Compared on the TRIMMED term, which is what actually gets pushed — comparing
  // the raw box meant typing a trailing space re-pushed a term the URL already
  // held. 500ms rather than 350: every push is a full round-trip of a query that
  // aggregates thousands of orders, so the shorter pause simply put more answers
  // in flight at once for no extra freshness.
  useEffect(() => {
    const term = query.trim();
    if (term === filters.q) return;
    const t = setTimeout(() => {
      pushedQuery.current = term;
      pushFilters({ q: term });
    }, 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, filters.q]);

  // Keep local state honest when the URL changes underneath (back button, a
  // link, or router.refresh() after a mutation).
  useEffect(() => {
    setTabLocal(filters.tab); setCampaignLocal(filters.campaign);
    setModeLocal(filters.mode); setCtypeLocal(filters.ctype);
    setSourceLocal(serverSource); setGroupByLocal(serverGroupBy);
    // Adopt the URL's term only when the user is not typing and it is not just
    // one of our own pushes coming back.
    if (!searchFocused.current && filters.q !== pushedQuery.current) {
      pushedQuery.current = filters.q;
      setQuery(filters.q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.tab, filters.campaign, filters.mode, filters.ctype, filters.q, serverSource, serverGroupBy]);

  const goToPage = (n: number) => {
    const next = new URLSearchParams(searchParams.toString());
    if (n > 1) next.set("page", String(n)); else next.delete("page");
    startNav(() => router.replace(`/admin/payments?${next.toString()}`, { scroll: false }));
  };
  const [openCampaign, setOpenCampaign] = useState<string | null>(null);
  const [campQuery, setCampQuery] = useState("");
  const [topQuery, setTopQuery] = useState("");
  const [slice, setSlice] = useState<Slice | null>(null);
  const [sheet, setSheet] = useState<
    null | "customer" | "driver" | "filter" | "invoice" | "share" | "export" | "list"
  >(null);
  const [activeCustomerId, setActiveCustomerId] = useState<string | null>(null);
  /**
   * Set when the customer sheet was opened from inside a campaign card, so it
   * shows that campaign's orders alone. Null when opened from the customer list,
   * where the whole range is the point.
   *
   * Without it, tapping "₹280 due" under August 07th opened a sheet listing
   * every campaign the customer has ever ordered in — and "Mark all paid" then
   * settled all 27 of them.
   */
  const [activeCampaign, setActiveCampaign] = useState<string | null>(null);
  /**
   * Orders fetched for the open customer sheet.
   *
   * The page holds orders only for the customers it lists, and the campaign
   * cards list every customer in the window — 644 against 50 — so opening one
   * of the other 594 found nothing locally and rendered a blank sheet. When a
   * sheet opens we ask for that customer's orders directly, scoped to the
   * campaign it was opened from.
   */
  const [fetchedOrders, setFetchedOrders] = useState<PaymentOrder[] | null>(null);
  const [fetchingCustomer, setFetchingCustomer] = useState(false);
  const [driverStage, setDriverStage] = useState<DriverStage>("all");
  const [confirmingDriverId, setConfirmingDriverId] = useState<string | null>(null);
  const [activeDriverId, setActiveDriverId] = useState<string | null>(null);
  const [activeOrder, setActiveOrder] = useState<PaymentOrder | null>(null);
  const [statementMode, setStatementMode] = useState(false);
  const [busy, setBusy] = useState(false);
  /** What the server refused on the last bulk settle, in the admin's words. */
  const [settleNote, setSettleNote] = useState<string | null>(null);

  // Optimistic overlay so marking paid updates every figure at once without a
  // round-trip. router.refresh() reconciles it afterwards.
  const [override, setOverride] = useState<Record<string, PayMode | null>>({});
  const paidOf = (o: PaymentOrder): PayMode | null =>
    o.id in override ? override[o.id] : o.paid_method;

  /* ---------- scope: date range -> filters -> tab ---------- */

  // The server already fetched exactly the chosen range, so there is nothing
  // left to slice here — everything below narrows by filters only.
  const rangeLabel = describeRange(from, to, today);

  /**
   * One shape whether the data came from Postgres (0035) or the old whole-window
   * fetch. Keeping the fallback alive means a deploy that lands before the
   * migration still renders — slowly, but correctly.
   */
  const D = useMemo(() => {
    if (page) {
      return {
        /** Already filtered by SQL, and scoped to the customers on THIS page. */
        orders: page.orders,
        summary: page.summary,
        counts: page.counts,
        typeCounts: page.typeCounts,
        campaigns: page.campaigns,
        customerTotal: page.customerTotal,
        handovers: page.handovers,
        serverPaged: true,
      };
    }
    // Pre-0035: filter here, exactly as before.
    const all = legacy?.orders ?? [];
    const ql = filters.q.trim().toLowerCase();
    const beforeType = all.filter((o) => {
      if (mode !== "All" && o.mode !== mode) return false;
      if (campaign !== "All" && o.campaign !== campaign) return false;
      if (ql && !o.customer_name.toLowerCase().includes(ql) && !o.customer_phone.includes(ql)) return false;
      return true;
    });
    const sc = ctype === "All" ? beforeType : beforeType.filter((o) => o.customer_type === ctype);
    const vis = sc.filter((o) => {
      if (tab === "paid" && !o.paid_method) return false;
      if (tab === "unpaid" && o.paid_method) return false;
      return true;
    });
    const custIds = new Set(vis.map((o) => o.customer_id));
    return {
      orders: vis,
      summary: {
        revenue: sc.reduce((s2, o) => s2 + o.amount, 0),
        collected: sc.filter((o) => o.paid_method).reduce((s2, o) => s2 + o.amount, 0),
        customerCount: new Set(sc.map((o) => o.customer_id)).size,
        driverCash: 0, driverUpi: 0, driverHanded: 0, driverDue: 0,
      },
      counts: {
        all: sc.length,
        paid: sc.filter((o) => o.paid_method).length,
        unpaid: sc.filter((o) => !o.paid_method).length,
      },
      typeCounts: {
        All: beforeType.length,
        Weekly: beforeType.filter((o) => o.customer_type === "Weekly").length,
        Monthly: beforeType.filter((o) => o.customer_type === "Monthly").length,
      },
      campaigns: [...new Set(all.map((o) => o.campaign))].sort(),
      customerTotal: custIds.size,
      handovers: legacy?.handovers ?? [],
      serverPaged: false,
    };
  }, [page, legacy, filters.q, mode, campaign, ctype, tab]);

  // `visible` is now whatever the current lens should render. Under 0035 the
  // filtering already happened in SQL, so these are pass-throughs — but the
  // names are kept so the render below is untouched.
  const rangeOrders = D.orders;
  const scoped = D.orders;
  const visible = D.orders;
  const typeCounts = D.typeCounts;
  const counts = D.counts;
  const campaignOptions = useMemo(() => {
    const set = new Set(D.campaigns);
    if (campaign !== "All") set.add(campaign);
    return [...set].sort();
  }, [D.campaigns, campaign]);

  const customerRows = useMemo(() => {
    const byCust = new Map<string, PaymentOrder[]>();
    for (const o of visible) {
      const arr = byCust.get(o.customer_id) ?? [];
      arr.push(o);
      byCust.set(o.customer_id, arr);
    }
    return [...byCust.entries()]
      .map(([id, orders]) => {
        const total = orders.reduce((s, o) => s + o.amount, 0);
        const unpaidOrders = orders.filter((o) => !paidOf(o));
        const unpaid = unpaidOrders.reduce((s, o) => s + o.amount, 0);
        const byCamp = new Map<string, { count: number; total: number; unpaid: number }>();
        for (const o of orders) {
          const c = byCamp.get(o.campaign) ?? { count: 0, total: 0, unpaid: 0 };
          c.count++;
          c.total += o.amount;
          if (!paidOf(o)) c.unpaid += o.amount;
          byCamp.set(o.campaign, c);
        }
        return {
          id,
          name: orders[0].customer_name,
          phone: orders[0].customer_phone,
          campaign: orders[0].campaign,
          orders,
          total,
          unpaid,
          unpaidCount: unpaidOrders.length,
          campaigns: [...byCamp.entries()],
        };
      })
      // Under "All", pay-per-order customers come first and the weekly/monthly
      // subscribers sit at the end: those two are chased as a billing cycle, not
      // order by order, so they would otherwise clutter the top of the list.
      .sort(
        (a, b) =>
          Number(isSubscription(a)) - Number(isSubscription(b)) ||
          b.unpaid - a.unpaid ||
          a.name.localeCompare(b.name),
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, override]);

  /**
   * "By campaign" groups every order in scope, not just this page's customers —
   * so it comes from its own server-side roll-up (migration 0036), fetched only
   * when the toggle is on. Deriving it from the page's orders would report
   * totals for 50 customers while looking entirely correct.
   */
  const campaignCards = useMemo(() => {
    if (serverCampaignCards) {
      return serverCampaignCards.map((c) => ({
        name: c.name,
        total: c.total,
        due: c.due,
        orders: [] as PaymentOrder[],
        orderCount: c.order_count,
        customers: c.customers,
      }));
    }
    const byCamp = new Map<string, PaymentOrder[]>();
    for (const o of visible) {
      const arr = byCamp.get(o.campaign) ?? [];
      arr.push(o);
      byCamp.set(o.campaign, arr);
    }
    return [...byCamp.entries()].map(([name, orders]) => {
      const total = orders.reduce((s2, o) => s2 + o.amount, 0);
      const due = orders.filter((o) => !paidOf(o)).reduce((s2, o) => s2 + o.amount, 0);
      const custIds = [...new Set(orders.map((o) => o.customer_id))];
      return {
        name, total, due, orders, orderCount: orders.length,
        customers: custIds.map((cid) => {
          const co = orders.filter((o) => o.customer_id === cid);
          return {
            id: cid,
            name: co[0].customer_name,
            count: co.length,
            total: co.reduce((s2, o) => s2 + o.amount, 0),
            due: co.filter((o) => !paidOf(o)).reduce((s2, o) => s2 + o.amount, 0),
          };
        }),
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverCampaignCards, visible, override]);

  /* ---------- drivers (aggregated by SQL when 0035/0036 are live) ---------- */

  /**
   * Driver figures cannot be derived from the customer page's orders — those
   * cover 50 customers, and a rider's holdings span everyone. So the Drivers tab
   * fetches its own server-side roll-up (migration 0036) and is only requested
   * when that tab is open.
   *
   * Receipts still come from the handover rows, which are cheap and already
   * loaded for the range.
   */
  const stagedDrivers = useMemo(() => {
    const withReceipts = (id: string) =>
      D.handovers
        .filter((h) => h.rider_id === id && h.meal_date >= from && h.meal_date <= to)
        .sort((a, b) => b.received_at.localeCompare(a.received_at));

    if (serverDriverRows) {
      return serverDriverRows.map((d) => {
        const receipts = withReceipts(d.id);
        return { ...d, days: new Set(d.orders.map((o) => o.meal_date)), receipts, lastReason: receipts[0]?.reason ?? null };
      });
    }

    // Pre-0036 fallback: aggregate from whatever orders we hold.
    const handedByKey = new Map<string, number>();
    for (const h of D.handovers) {
      const k = `${h.rider_id}|${h.meal_date}`;
      handedByKey.set(k, (handedByKey.get(k) ?? 0) + Number(h.amount));
    }
    const byDriver = new Map<
      string,
      { cash: number; upi: number; handed: number; pending: number; orders: PaymentOrder[]; days: Set<string> }
    >();
    for (const o of scoped) {
      if (!o.rider_id) continue;
      const d = byDriver.get(o.rider_id) ?? {
        cash: 0, upi: 0, handed: 0, pending: 0, orders: [], days: new Set<string>(),
      };
      d.cash += o.cash_paid;
      d.upi += o.upi_paid;
      if (o.cash_paid > 0) d.orders.push(o);
      d.days.add(o.meal_date);
      byDriver.set(o.rider_id, d);
    }
    // Pending is summed per (driver, day): a handover settles one day's round,
    // so a surplus on Monday must not cancel Tuesday's shortfall.
    for (const [rid, d] of byDriver) {
      const cashByDay = new Map<string, number>();
      for (const o of scoped) {
        if (o.rider_id !== rid || o.cash_paid <= 0) continue;
        cashByDay.set(o.meal_date, (cashByDay.get(o.meal_date) ?? 0) + o.cash_paid);
      }
      let handed = 0;
      let pending = 0;
      for (const [day, cash] of cashByDay) {
        const h = Math.min(handedByKey.get(`${rid}|${day}`) ?? 0, cash);
        handed += h;
        pending += Math.max(0, cash - h);
      }
      d.handed = handed;
      d.pending = pending;
    }
    return [...byDriver.entries()]
      .map(([id, d]) => {
        const meta = driverNames.find((x) => x.id === id);
        const receipts = withReceipts(id);
        return {
          id,
          name: meta?.name ?? "Unknown",
          phone: meta?.phone ?? "",
          ...d,
          receipts,
          lastReason: receipts[0]?.reason ?? null,
        };
      })
      .filter((d) => d.orders.length > 0 || d.cash > 0)
      .sort((a, b) => b.pending - a.pending || a.name.localeCompare(b.name));
  }, [serverDriverRows, scoped, D.handovers, driverNames, from, to]);

  /**
   * Stage filter for the Drivers list. The tiles and the overview above stay on
   * `stagedDrivers` — they describe the whole range, and must not move when the
   * list is narrowed to one point of the chain.
   */
  const driverRows = useMemo(
    () =>
      driverStage === "all"
        ? stagedDrivers
        : stagedDrivers.filter((d) => driverBucket(d) === driverStage),
    [stagedDrivers, driverStage],
  );

  /* ---------- overview ---------- */

  /**
   * Marking an order paid updates every figure instantly, with no round trip.
   * The tiles now come from SQL and describe the WHOLE scope, so they cannot see
   * that optimistic edit — this replays it on top. Only orders actually on
   * screen can be marked, so the delta is always computable from what we hold.
   * router.refresh() reconciles afterwards and the delta returns to zero.
   */
  const overrideDelta = useMemo(() => {
    let amount = 0;
    let paidCount = 0;
    for (const o of D.orders) {
      if (!(o.id in override)) continue;
      const now = override[o.id];
      const was = o.paid_method;
      if (!was && now) { amount += o.amount; paidCount += 1; }
      else if (was && !now) { amount -= o.amount; paidCount -= 1; }
    }
    return { amount, paidCount };
  }, [D.orders, override]);

  const revenue = D.summary.revenue;
  const collected = D.summary.collected + overrideDelta.amount;
  const custCount = D.summary.customerCount;
  const tabCounts = {
    all: counts.all,
    paid: counts.paid + overrideDelta.paidCount,
    unpaid: counts.unpaid - overrideDelta.paidCount,
  };
  const driverDue = D.serverPaged && serverDriverRows === null
    ? D.summary.driverDue : stagedDrivers.reduce((s, d) => s + d.pending, 0);
  const driverCash = D.serverPaged && serverDriverRows === null
    ? D.summary.driverCash : stagedDrivers.reduce((s, d) => s + d.cash, 0);
  const driverHanded = D.serverPaged && serverDriverRows === null
    ? D.summary.driverHanded : stagedDrivers.reduce((s, d) => s + d.handed, 0);
  const driverUpi = D.serverPaged && serverDriverRows === null
    ? D.summary.driverUpi : stagedDrivers.reduce((s, d) => s + d.upi, 0);
  const isDrv = source === "drivers";
  // Belt-and-braces: even if `source` somehow lands on "revenue" without the
  // tab being rendered, a sub-admin never gets the revenue surface.
  const isRev = canSeeRevenue && source === "revenue";

  /* ---------- revenue analytics (same scoped set) ---------- */

  const rev = useMemo(() => {
    const total = scoped.reduce((s, o) => s + o.amount, 0);
    const paidList = scoped.filter((o) => paidOf(o));
    const upiIn = paidList.filter((o) => paidOf(o) === "UPI").reduce((s, o) => s + o.amount, 0);
    const cashIn = paidList.filter((o) => paidOf(o) === "Cash").reduce((s, o) => s + o.amount, 0);
    const dueOut = scoped.filter((o) => !paidOf(o)).reduce((s, o) => s + o.amount, 0);

    const plans = (["Weekly", "Monthly", "Per order"] as const)
      .map((t) => {
        const list = scoped.filter((o) => o.customer_type === t);
        const sum = list.reduce((s, o) => s + o.amount, 0);
        const paid = list.filter((o) => paidOf(o)).reduce((s, o) => s + o.amount, 0);
        return {
          key: t as string,
          label: t === "Per order" ? "Pay per order" : `${t} subscription`,
          customers: new Set(list.map((o) => o.customer_id)).size,
          orders: list.length,
          total: sum,
          paid,
          due: sum - paid,
        };
      })
      .filter((p) => p.total > 0);

    const byCamp = new Map<string, PaymentOrder[]>();
    for (const o of scoped) {
      const a = byCamp.get(o.campaign) ?? [];
      a.push(o);
      byCamp.set(o.campaign, a);
    }
    const campaigns = [...byCamp.entries()]
      .map(([name, list]) => {
        const sum = list.reduce((s, o) => s + o.amount, 0);
        const due = list.filter((o) => !paidOf(o)).reduce((s, o) => s + o.amount, 0);
        return {
          name,
          total: sum,
          due,
          orders: list.length,
          customers: new Set(list.map((o) => o.customer_id)).size,
        };
      })
      .sort((a, b) => b.total - a.total);

    const byCust = new Map<string, PaymentOrder[]>();
    for (const o of scoped) {
      const a = byCust.get(o.customer_id) ?? [];
      a.push(o);
      byCust.set(o.customer_id, a);
    }
    const customers = [...byCust.entries()]
      .map(([id, list]) => ({
        id,
        name: list[0].customer_name,
        type: list[0].customer_type,
        orders: list.length,
        total: list.reduce((s, o) => s + o.amount, 0),
        due: list.filter((o) => !paidOf(o)).reduce((s, o) => s + o.amount, 0),
      }))
      .sort((a, b) => b.total - a.total);

    return { total: total || 1, rawTotal: total, upiIn, cashIn, dueOut, plans, campaigns, customers };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scoped, override]);

  /**
   * Every drill-down is a filter over `scoped`, so the sheet always reconciles
   * with the number that opened it — that is the whole point of the feature.
   */
  const sliceOrders = useMemo(() => {
    if (!slice) return [];
    return scoped.filter((o) => {
      switch (slice.kind) {
        case "paid": return !!paidOf(o);
        case "unpaid": return !paidOf(o);
        case "mode": return paidOf(o) === slice.value;
        case "type": return o.customer_type === slice.value;
        case "campaign": return o.campaign === slice.value;
        case "drvcash": return o.cash_paid > 0;
        default: return true;
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scoped, slice, override]);

  function openSlice(s: Slice) {
    setSlice(s);
    setSheet("list");
  }

  // Fetched orders win: they are already campaign-scoped by SQL and cover
  // customers the page never loaded. The local filter stays as the fallback for
  // an environment without migration 0035.
  const activeCustomerOrders = useMemo(() => {
    if (!activeCustomerId) return [];
    if (fetchedOrders) return fetchedOrders;
    return rangeOrders.filter(
      (o) =>
        o.customer_id === activeCustomerId &&
        (activeCampaign === null || o.campaign === activeCampaign),
    );
  }, [rangeOrders, activeCustomerId, activeCampaign, fetchedOrders]);

  /**
   * The sheet header. Falls back to building a row out of the fetched orders
   * when the customer is not on the current page — which is the usual case from
   * a campaign card, and used to leave the sheet rendering nothing at all.
   */
  const activeCustomer: CustRow | null = useMemo(() => {
    const onPage = customerRows.find((c) => c.id === activeCustomerId);
    if (onPage) return onPage;
    const first = activeCustomerOrders[0];
    if (!activeCustomerId || !first) return null;
    const unpaidOrders = activeCustomerOrders.filter((o) => !paidOf(o));
    return {
      id: activeCustomerId,
      name: first.customer_name,
      phone: first.customer_phone,
      campaign: first.campaign,
      orders: activeCustomerOrders,
      total: activeCustomerOrders.reduce((s, o) => s + o.amount, 0),
      unpaid: unpaidOrders.reduce((s, o) => s + o.amount, 0),
      unpaidCount: unpaidOrders.length,
      campaigns: [],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerRows, activeCustomerId, activeCustomerOrders, override]);

  // Ask for the open customer's orders. Cleared first so a stale list from the
  // previous customer can never be shown against this one's name.
  useEffect(() => {
    if (!activeCustomerId) return;
    let live = true;
    setFetchedOrders(null);
    // A note about what was left on one customer's tab must never be read
    // against the next customer's name.
    setSettleNote(null);
    setFetchingCustomer(true);
    fetch("/api/admin/payments/customer-orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_id: activeCustomerId,
        from,
        to,
        campaign: activeCampaign,
      }),
    })
      .then((r) => r.json())
      .then((j) => {
        if (live && Array.isArray(j.orders)) setFetchedOrders(j.orders as PaymentOrder[]);
      })
      .catch(() => {})
      .finally(() => {
        if (live) setFetchingCustomer(false);
      });
    return () => {
      live = false;
    };
  }, [activeCustomerId, activeCampaign, from, to]);
  // Looked up in the unfiltered set so an open sheet survives a chip change.
  const activeDriver = stagedDrivers.find((d) => d.id === activeDriverId) ?? null;
  const activeFilters =
    (campaign !== "All" ? 1 : 0) + (mode !== "All" ? 1 : 0) +
    (query.trim() ? 1 : 0);

  /* ---------- writes ---------- */

  async function markPaid(orderId: string, method: PayMode | null) {
    setBusy(true);
    setOverride((p) => ({ ...p, [orderId]: method }));
    const res = await fetch("/api/admin/payments/acknowledge-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order_id: orderId, method: (method ?? "cash").toLowerCase(), undo: method === null }),
    });
    setBusy(false);
    if (!res.ok) {
      // Roll the optimistic flip back rather than leave the page lying.
      setOverride((p) => {
        const n = { ...p };
        delete n[orderId];
        return n;
      });
      return;
    }
    router.refresh();
  }

  /**
   * Confirm a driver's outstanding receipts straight from the list — the third
   * settlement stage, worked as a queue rather than one sheet at a time.
   */
  async function confirmDriverReceipts(driverId: string, ids: string[]) {
    if (!ids.length || confirmingDriverId) return;
    setConfirmingDriverId(driverId);
    const res = await fetch("/api/admin/cash-handovers/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handover_ids: ids }),
    });
    setConfirmingDriverId(null);
    if (!res.ok) return;
    router.refresh();
  }

  async function markAllPaid(customerId: string, how: PayMode, throughDate: string) {
    // Only what falls inside the cycle being closed. The sheet lists orders up to
    // today, so an unfiltered sweep took the running cycle's orders with it —
    // that is how a Monday order came to be paid while closing the week before.
    const unpaid = activeCustomerOrders.filter(
      (o) => !paidOf(o) && o.meal_date <= throughDate,
    );
    if (!unpaid.length) return;
    setBusy(true);
    setOverride((p) => {
      const n = { ...p };
      for (const o of unpaid) n[o.id] = how;
      return n;
    });
    // Send the exact orders this sheet listed, plus the cutoff. The endpoint used
    // to take only the customer id and settle their entire history, so settling a
    // visible day's orders also cleared older weekly/monthly bills outside the
    // window. The server re-checks the cutoff and refuses undelivered orders, so
    // what comes back may be less than what was sent.
    const res = await fetch("/api/admin/payments/mark-customer-paid", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_ids: [customerId],
        order_ids: unpaid.map((o) => o.id),
        through_date: throughDate,
        method: how === "Cash" ? "cash" : "upi",
      }),
    });
    setBusy(false);
    if (!res.ok) {
      // Roll the optimistic flip back — markPaid() already does this. Without
      // it a failed call left every tile, count and card on the page reading
      // "settled" until a hard reload.
      setOverride((p) => {
        const n = { ...p };
        for (const o of unpaid) delete n[o.id];
        return n;
      });
      return;
    }
    /**
     * Drop the optimistic flip for anything the server refused, so the rows go
     * back to unpaid instead of reading settled until a reload. A refusal the
     * admin never sees looks exactly like the bug being fixed, in the other
     * direction — so it is also reported.
     */
    const body = (await res.json().catch(() => null)) as
      | { skipped?: { order_id: string; reason: string }[] }
      | null;
    const refused = body?.skipped ?? [];
    if (refused.length) {
      setOverride((p) => {
        const n = { ...p };
        for (const s of refused) delete n[s.order_id];
        return n;
      });
      const undelivered = refused.filter((s) => s.reason === "not_delivered").length;
      setSettleNote(
        undelivered > 0
          ? `${undelivered} ${undelivered === 1 ? "order was" : "orders were"} left on the tab — not delivered yet.`
          : `${refused.length} ${refused.length === 1 ? "order was" : "orders were"} left on the tab.`,
      );
    }
    router.refresh();
  }

  return (
    <div className="-mx-4 -my-4 min-h-screen bg-[#F4F6F4] sm:-mx-6">
      {/* Header */}
      <div className="border-b border-[#EEF1EF] bg-white px-5 py-3.5">
        <div className="mx-auto flex max-w-[440px] items-center gap-3">
          <div className="flex-1">
            <div className="flex items-baseline gap-[7px]">
              <span className="text-[19px] font-extrabold tracking-[-0.01em] text-[#141A17]">Food X</span>
              <span className="text-[13px] font-bold text-[#DC2626]">Admin</span>
            </div>
            <div className="mt-0.5 text-[11px] font-bold tracking-[0.16em] text-[#7A8A82]">PAYMENTS</div>
          </div>
          <button
            type="button"
            onClick={() => setSheet("export")}
            className="flex h-[38px] items-center gap-[7px] rounded-[12px] bg-[#FEF2F2] px-[13px] hover:bg-[#E2EFE8]"
          >
            <Download className="h-4 w-4 text-[#DC2626]" strokeWidth={2.3} />
            <span className="text-[13px] font-bold text-[#DC2626]">Export</span>
          </button>
        </div>
      </div>

      <div className="mx-auto flex max-w-[440px] flex-col gap-3.5 px-[18px] pb-10 pt-[18px]">
        {/* Source switch */}
        <Segmented>
          <SegBtn small on={source === "customers"} onClick={() => setSource("customers")}>Customers</SegBtn>
          <SegBtn small on={isDrv} onClick={() => setSource("drivers")}>
            Drivers
            <Badge amber={driverDue > 0} small>{rupee(driverDue)}</Badge>
          </SegBtn>
          {canSeeRevenue && (
            <SegBtn small on={isRev} onClick={() => setSource("revenue")}>Revenue</SegBtn>
          )}
        </Segmented>

        {/* Overview */}
        <div className="rounded-[22px] bg-[#450A0A] px-5 py-[22px] text-white">
          <div className="flex items-baseline justify-between gap-3">
            <div className="text-[11px] font-extrabold tracking-[0.16em] text-white/60">
              {isDrv
                ? "DUE FROM DRIVERS"
                : from === to && to === today
                  ? "TODAY'S REVENUE"
                  : "REVENUE"}
            </div>
            <div className="shrink-0 text-[12px] font-bold text-white/60">
              {rangeLabel}
            </div>
          </div>
          {/* Drivers' headline is a per-driver aggregate — a partial handover
              cannot be expressed as a set of whole orders, so no order list could
              sum to it. Deliberately not tappable. */}
          <button
            type="button"
            disabled={isDrv}
            onClick={() => openSlice({ kind: "all", title: "All orders" })}
            className="mt-2.5 flex w-fit items-baseline gap-2.5 disabled:cursor-default"
          >
            <span className="text-[40px] font-extrabold leading-[1.05] tracking-[-0.035em]">
              {rupee(isDrv ? driverDue : revenue)}
            </span>
            {!isDrv && <Chev color="rgba(255,255,255,.55)" />}
          </button>
          <div className="mt-1.5 text-[13px] text-white/65">
            {isDrv
              ? `${stagedDrivers.filter((d) => d.pending > 0).length === 1 ? "1 driver" : `${stagedDrivers.filter((d) => d.pending > 0).length} drivers`} holding cash · ${rangeOrders.length} deliveries`
              : `${visible.length} orders · ${custCount} customers`}
          </div>
          <div className="mt-5 flex gap-2.5">
            <Tile
              label={isDrv ? "CASH COLLECTED" : "COLLECTED"}
              value={rupee(isDrv ? driverCash : collected)}
              color="#FCA5A5"
              onClick={() =>
                openSlice(
                  isDrv
                    ? { kind: "drvcash", title: "Cash orders assigned to drivers" }
                    : { kind: "paid", title: "Collected" },
                )
              }
            />
            <Tile
              label={isDrv ? "HANDED OVER" : "PENDING"}
              value={rupee(isDrv ? driverHanded : revenue - collected)}
              color="#F4B183"
              onClick={isDrv ? undefined : () => openSlice({ kind: "unpaid", title: "Pending" })}
            />
          </div>
          {/* UPI never passes through a driver's hands — visibly outside the maths. */}
          {isDrv && (
            <div className="mt-3.5 flex justify-between border-t border-white/[0.12] pt-3.5 text-[13px] text-white/55">
              <span>Collected by UPI (no handover)</span>
              <span className="font-bold text-white/85">{rupee(driverUpi)}</span>
            </div>
          )}
        </div>

        {/* Search + filters are shared by all three tabs — never leave a filter
            applied but unreachable. */}
        <div className="flex gap-2.5">
          <div className="flex h-[46px] flex-1 items-center gap-2.5 rounded-[14px] border border-[#E3E8E5] bg-white px-3.5">
            <Search className="h-[17px] w-[17px] shrink-0 text-[#9AA8A1]" strokeWidth={2.2} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => (searchFocused.current = true)}
              onBlur={() => (searchFocused.current = false)}
              placeholder={isRev ? "Search customer or campaign" : "Search customer or phone"}
              className="min-w-0 flex-1 bg-transparent text-[15px] text-[#141A17] outline-none placeholder:text-[#9AA8A1]"
            />
          </div>
          <button
            type="button"
            onClick={() => setRangeSheet(true)}
            aria-label="Date range"
            className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-[14px] border"
            style={{
              borderColor: from === ALL_TIME_FROM ? "#E3E8E5" : "#DC2626",
              background: from === ALL_TIME_FROM ? "#fff" : "#DC2626",
            }}
          >
            <CalendarDays
              className="h-[18px] w-[18px]"
              strokeWidth={2.2}
              style={{ color: from === ALL_TIME_FROM ? "#141A17" : "#fff" }}
            />
          </button>
          <button
            type="button"
            onClick={() => setSheet("filter")}
            aria-label="Filters"
            className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-[14px] border"
            style={{ borderColor: activeFilters ? "#DC2626" : "#E3E8E5", background: activeFilters ? "#DC2626" : "#fff" }}
          >
            <Filter className="h-[18px] w-[18px]" strokeWidth={2.2} style={{ color: activeFilters ? "#fff" : "#141A17" }} />
          </button>
        </div>

        {isRev ? (
          <RevenueTab
            rev={rev}
            rangeLabel={rangeLabel}
            today={today}
            campQuery={campQuery}
            onCampQuery={setCampQuery}
            topQuery={topQuery}
            onTopQuery={setTopQuery}
            onSlice={openSlice}
            onCustomer={(id) => { setActiveCustomerId(id); setSheet("customer"); }}
          />
        ) : isDrv ? (
          <div className="flex flex-col gap-3.5">
            {/* Where each driver's cash has got to. The counts are what make the
                queue visible — "Handed over 3" is three drivers waiting on an
                admin, which is otherwise only discoverable by opening sheets. */}
            <div className="no-scrollbar -mx-[2px] flex gap-2 overflow-x-auto px-[2px]">
              {STAGE_CHIPS.map((c) => {
                const on = driverStage === c.key;
                const count =
                  c.key === "all"
                    ? stagedDrivers.length
                    : stagedDrivers.filter((d) => driverBucket(d) === c.key).length;
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => setDriverStage(c.key)}
                    className="flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-[9px] text-[13px] font-bold"
                    style={{
                      borderColor: on ? "#DC2626" : "#E3E8E5",
                      background: on ? "#DC2626" : "#fff",
                      color: on ? "#fff" : "#54655C",
                    }}
                  >
                    {c.label}
                    <span
                      className="rounded-full px-[6px] py-px text-[11px] font-extrabold"
                      style={{
                        background: on ? "rgba(255,255,255,.2)" : "#F2F5F3",
                        color: on ? "#fff" : "#8A968F",
                      }}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
            {driverRows.map((d) => (
              <DriverRow
                key={d.id}
                driver={d}
                confirming={confirmingDriverId === d.id}
                onConfirm={(ids) => confirmDriverReceipts(d.id, ids)}
                onOpen={() => {
                  setActiveDriverId(d.id);
                  setSheet("driver");
                }}
              />
            ))}
            {driverRows.length === 0 && (
              <Empty
                title={driverStage === "all" ? "No driver cash" : "Nothing at this stage"}
                sub={
                  driverStage === "all"
                    ? "No cash orders in this range."
                    : "No driver's cash is at that point of the chain right now."
                }
              />
            )}
          </div>
        ) : (
          <>
            <Segmented>
              {(["all", "paid", "unpaid"] as const).map((t) => (
                <SegBtn key={t} on={tab === t} onClick={() => setTab(t)}>
                  {t === "all" ? "All" : t === "paid" ? "Paid" : "Unpaid"}
                  <Badge active={tab === t}>{tabCounts[t]}</Badge>
                </SegBtn>
              ))}
            </Segmented>

            {/* Billing arrangement. Chips rather than a second segmented row so
                it reads as a narrowing of the list above, not a peer of the
                Paid/Unpaid tabs. Counts come from the set BEFORE this filter, so
                picking Weekly never makes Monthly read zero. */}
            <div className="no-scrollbar flex gap-2 overflow-x-auto pb-0.5">
              {CTYPE_CHIPS.map(({ label, value }) => {
                const on = ctype === value;
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setCtype(value)}
                    className="flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-[9px] text-[13px] font-bold"
                    style={{
                      borderColor: on ? "#DC2626" : "#E3E8E5",
                      background: on ? "#FEF2F2" : "#fff",
                      color: on ? "#DC2626" : "#54655C",
                    }}
                  >
                    {label}
                    <span
                      className="rounded-full px-[7px] py-0.5 text-[12px] font-extrabold"
                      style={{
                        background: on ? "#fff" : "#F4F6F4",
                        color: on ? "#DC2626" : "#8A968F",
                      }}
                    >
                      {ctypeCount(typeCounts, value)}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2.5">
              <div className="flex flex-1 items-center gap-2 text-[13px] text-[#7A8A82]">
                {groupBy === "campaign"
                  ? `${campaignCards.length} ${campaignCards.length === 1 ? "campaign" : "campaigns"}`
                  : D.customerTotal > customerRows.length
                    // Say what you are seeing OF what matched, so a pager that
                    // shows 50 of 650 never reads as "only 50 customers owe you".
                    ? `${(pageNo - 1) * pageSize + 1}–${(pageNo - 1) * pageSize + customerRows.length} of ${D.customerTotal} customers`
                    : `${customerRows.length} ${customerRows.length === 1 ? "customer" : "customers"}`}
                {navPending && <Spinner className="h-3.5 w-3.5" />}
                <PendingAnnouncer show={navPending} />
              </div>
              <div className="flex gap-1 rounded-[11px] bg-[#E9EDEB] p-1">
                {(["customer", "campaign"] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGroupBy(g)}
                    className={`rounded-[9px] px-3 py-[7px] text-[13px] font-bold ${
                      groupBy === g ? "bg-white text-[#141A17] shadow-[0_1px_3px_rgba(16,32,24,0.1)]" : "text-[#7A8A82]"
                    }`}
                  >
                    By {g}
                  </button>
                ))}
              </div>
            </div>

            {groupBy === "campaign"
              ? campaignCards.map((cg) => (
                  <CampaignCard
                    key={cg.name}
                    card={cg}
                    open={openCampaign === cg.name}
                    onToggle={() => setOpenCampaign(openCampaign === cg.name ? null : cg.name)}
                    onPickCustomer={(cid) => {
                      setActiveCustomerId(cid);
                      // Scope the sheet to the campaign it was opened from.
                      setActiveCampaign(cg.name);
                      setSheet("customer");
                    }}
                  />
                ))
              : customerRows.map((c) => (
                  <CustomerRow
                    key={c.id}
                    row={c}
                    rangeLabel={rangeLabel}
                    onOpen={() => {
                      setActiveCustomerId(c.id);
                      // The customer list is range-wide, not campaign-scoped.
                      setActiveCampaign(null);
                      setSheet("customer");
                    }}
                  />
                ))}

            {(groupBy === "campaign" ? campaignCards.length : customerRows.length) === 0 && (
              <Empty title="Nothing here" sub="No customers match this tab and filter." />
            )}

            {groupBy === "customer" && D.customerTotal > pageSize && (
              <div className="flex items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  disabled={pageNo <= 1 || navPending}
                  onClick={() => goToPage(pageNo - 1)}
                  className="rounded-[11px] border border-[#E3E8E5] bg-white px-4 py-2 text-[13px] font-bold text-[#141A17] disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="text-[13px] tabular-nums text-[#7A8A82]">
                  Page {pageNo} of {Math.max(1, Math.ceil(D.customerTotal / pageSize))}
                </span>
                <button
                  type="button"
                  disabled={pageNo >= Math.ceil(D.customerTotal / pageSize) || navPending}
                  onClick={() => goToPage(pageNo + 1)}
                  className="rounded-[11px] border border-[#E3E8E5] bg-white px-4 py-2 text-[13px] font-bold text-[#141A17] disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* ---------- sheets ---------- */}

      <Sheet open={rangeSheet} onClose={() => setRangeSheet(false)}>
        <RangeSheet from={from} to={to} today={today} rangeLabel={rangeLabel} />
      </Sheet>

      <Sheet open={sheet === "filter"} onClose={() => setSheet(null)}>
        <div className="flex items-center justify-between">
          <div className="text-[20px] font-extrabold tracking-[-0.02em] text-[#141A17]">Filters</div>
          <button
            type="button"
            onClick={() => { setCampaign("All"); setMode("All"); }}
            className="text-[14px] font-bold text-[#DC2626]"
          >
            Clear all
          </button>
        </div>
        <FilterGroup label="CAMPAIGN" values={["All", ...campaignOptions]} selected={campaign} onPick={setCampaign} />
        <FilterGroup label="PAYMENT MODE" values={["All", "UPI", "Cash"]} selected={mode} onPick={(v) => setMode(v as "All" | PayMode)} />
        <button
          type="button"
          onClick={() => setSheet(null)}
          className="mt-[26px] flex h-[54px] w-full items-center justify-center rounded-[16px] bg-[#141A17] text-[16px] font-bold text-white hover:bg-black"
        >
          {isRev
            ? `Show ${rupee(revenue)} · ${scoped.length} ${scoped.length === 1 ? "order" : "orders"}`
            : isDrv
              ? `Show ${driverRows.length} ${driverRows.length === 1 ? "driver" : "drivers"}`
              : `Show ${customerRows.length} ${customerRows.length === 1 ? "customer" : "customers"}`}
        </button>
      </Sheet>

      <Sheet open={sheet === "customer"} onClose={() => setSheet(null)}>
        {/* Most customers opened from a campaign card are not on the current
            page, so their orders arrive a moment later. Say so rather than
            render an empty sheet that looks like they have nothing owing. */}
        {!activeCustomer && (
          <div className="py-10 text-center text-[14px] text-[#7A8A82]">
            {fetchingCustomer ? "Loading orders…" : "No orders for this customer in this range."}
          </div>
        )}
        {activeCustomer && (
          <CustomerSheet
            /* Keyed so the cutoff (and the method chooser) reset per customer —
               a Weekly customer's last-Sunday cutoff must not carry over to the
               Monthly customer opened next. */
            key={activeCustomer.id}
            row={activeCustomer}
            orders={activeCustomerOrders}
            scopeLabel={activeCampaign}
            paidOf={paidOf}
            rangeLabel={rangeLabel}
            today={today}
            busy={busy}
            settleNote={settleNote}
            onMarkPaid={markPaid}
            onMarkAll={(how, throughDate) =>
              markAllPaid(activeCustomer.id, how, throughDate)
            }
            onInvoice={(o) => { setActiveOrder(o); setStatementMode(false); setSheet("invoice"); }}
            onStatement={() => { setStatementMode(true); setSheet("share"); }}
          />
        )}
      </Sheet>

      <Sheet open={sheet === "invoice"} onClose={() => setSheet(null)}>
        {activeOrder && (
          <InvoiceSheet order={activeOrder} paid={paidOf(activeOrder)} onShare={() => setSheet("share")} />
        )}
      </Sheet>

      <Sheet open={sheet === "share"} onClose={() => setSheet(null)}>
        {activeCustomer && (
          <ShareSheet
            customer={activeCustomer}
            order={statementMode ? null : activeOrder}
            orders={activeCustomerOrders}
            paidOf={paidOf}
            rangeLabel={rangeLabel}
            
          />
        )}
      </Sheet>

      <Sheet open={sheet === "driver"} onClose={() => setSheet(null)}>
        {activeDriver && (
          <DriverSheet
            driver={activeDriver}
            date={to}
            from={from}
            rangeLabel={rangeLabel}
            onDone={() => { setSheet(null); router.refresh(); }}
          />
        )}
      </Sheet>

      <Sheet open={sheet === "list"} onClose={() => setSheet(null)}>
        {slice && (
          <SliceSheet
            title={slice.title}
            orders={sliceOrders}
            paidOf={paidOf}
            rangeLabel={rangeLabel}
            
            onCustomer={(id) => {
              setActiveCustomerId(id);
              // The drill-down list spans whatever the tile covered, so the
              // sheet must not inherit a campaign scope from an earlier open.
              setActiveCampaign(null);
              setSheet("customer");
            }}
            onClose={() => setSheet(null)}
          />
        )}
      </Sheet>

      <Sheet open={sheet === "export"} onClose={() => setSheet(null)}>
        <ExportSheet
          isDrv={isDrv}
          isRev={isRev}
          from={from}
          to={to}
          rangeLabel={rangeLabel}
          tab={tab}
          campaign={campaign}
          mode={mode}
          ctype={ctype}
          query={query}
          total={isDrv ? driverCash : revenue}
          rowCount={isDrv ? driverRows.length : customerRows.length}
          onChangeFilters={() => setSheet("filter")}
        />
      </Sheet>
    </div>
  );
}

/* ---------- small shared bits ---------- */

function Segmented({ children }: { children: React.ReactNode }) {
  return <div className="flex gap-1.5 rounded-[14px] bg-[#E9EDEB] p-[5px]">{children}</div>;
}
function SegBtn({
  on, onClick, children, small,
}: { on: boolean; onClick: () => void; children: React.ReactNode; small?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-w-0 flex-1 items-center justify-center gap-[6px] rounded-[11px] py-[11px] font-bold ${
        small ? "text-[14px]" : "text-[15px]"
      } ${on ? "bg-white text-[#141A17] shadow-[0_1px_3px_rgba(16,32,24,0.1)]" : "text-[#7A8A82]"}`}
    >
      {children}
    </button>
  );
}
function Badge({
  children, amber, active, small,
}: { children: React.ReactNode; amber?: boolean; active?: boolean; small?: boolean }) {
  return (
    <span
      className={`shrink-0 rounded-full font-extrabold ${small ? "px-1.5 py-0.5 text-[11px]" : "px-[7px] py-0.5 text-[12px]"}`}
      style={
        amber !== undefined
          ? { background: amber ? "#FBEEE4" : "#FEF2F2", color: amber ? "#B4601C" : "#DC2626" }
          : { background: active ? "#FEF2F2" : "rgba(255,255,255,.55)", color: active ? "#DC2626" : "#8A968F" }
      }
    >
      {children}
    </span>
  );
}
function Tile({
  label, value, color, onClick,
}: { label: string; value: string; color: string; onClick?: () => void }) {
  return (
    <button
      type="button"
      disabled={!onClick}
      onClick={onClick}
      className="flex-1 rounded-[14px] bg-white/[0.09] px-3.5 py-[13px] text-left disabled:cursor-default enabled:hover:bg-white/[0.16]"
    >
      <div className="text-[11px] font-bold tracking-[0.1em] text-white/55">{label}</div>
      <div className="mt-[5px] flex items-baseline gap-1.5">
        <span className="text-[20px] font-extrabold tracking-[-0.02em]" style={{ color }}>{value}</span>
        {onClick && <Chev color={color} size={13} />}
      </div>
    </button>
  );
}

function Chev({ color, size = 17 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      <path d="M9 5.5 15.5 12 9 18.5" />
    </svg>
  );
}
function Empty({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="rounded-[18px] bg-white px-5 py-7 text-center shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
      <div className="text-[15px] font-bold text-[#141A17]">{title}</div>
      <div className="mt-1.5 text-[13px] leading-[1.45] text-[#7A8A82]">{sub}</div>
    </div>
  );
}
function FilterGroup({
  label, values, selected, onPick,
}: { label: string; values: string[]; selected: string; onPick: (v: string) => void }) {
  return (
    <div className="mt-5">
      <div className="text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">{label}</div>
      <div className="mt-[11px] flex flex-wrap gap-2">
        {values.map((v) => {
          const on = selected === v;
          return (
            <button
              key={v}
              type="button"
              onClick={() => onPick(v)}
              className="rounded-full border px-3.5 py-2.5 text-[14px] font-bold"
              style={{
                borderColor: on ? "#DC2626" : "#E3E8E5",
                background: on ? "#DC2626" : "#fff",
                color: on ? "#fff" : "#54655C",
              }}
            >
              {v}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- rows ---------- */

type CustRow = {
  id: string; name: string; phone: string; campaign: string;
  orders: PaymentOrder[]; total: number; unpaid: number; unpaidCount: number;
  campaigns: [string, { count: number; total: number; unpaid: number }][];
};

function CustomerRow({ row, rangeLabel, onOpen }: { row: CustRow; rangeLabel: string; onOpen: () => void }) {
  const due = row.unpaid > 0;
  return (
    <div className="overflow-hidden rounded-[18px] bg-white shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 p-4 text-left">
        <span
          className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-[12px] text-[15px] font-extrabold"
          style={{ background: due ? "#FBEEE4" : "#FEF2F2", color: due ? "#B4601C" : "#DC2626" }}
        >
          {row.name.trim()[0]?.toUpperCase() ?? "?"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-bold leading-[1.3] text-[#141A17]">{row.name}</span>
          <span className="mt-[3px] block text-[13px] text-[#7A8A82]">
            {`${row.phone} · ${row.orders.length} ${row.orders.length === 1 ? "order" : "orders"} · ${row.campaigns.length} ${row.campaigns.length === 1 ? "campaign" : "campaigns"}`}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-[17px] font-extrabold tracking-[-0.01em]" style={{ color: due ? "#B4601C" : "#DC2626" }}>
            {rupee(due ? row.unpaid : row.total)}
          </span>
          {/* Suppressed when due equals total — the gross is secondary. */}
          {due && row.unpaid !== row.total && (
            <span className="mt-0.5 block text-[11px] text-[#9AA8A1]">of {rupee(row.total)}</span>
          )}
          <span
            className="mt-[3px] block text-[11px] font-extrabold tracking-[0.08em]"
            style={{ color: due ? "#9AA8A1" : "#DC2626" }}
          >
            {!due ? "PAID" : row.unpaidCount > 1 ? `${row.unpaidCount} ORDERS DUE` : `${rupee(row.unpaid)} DUE`}
          </span>
        </span>
        <Chevron />
      </button>
      {row.campaigns.length > 0 && (
        <div className="border-t border-[#EEF1EF] px-4 pb-3.5 pt-2.5">
          {row.campaigns.map(([name, v]) => (
            <div key={name} className="flex items-baseline justify-between gap-2.5 py-[7px]">
              <div className="text-[13px] text-[#54655C]">
                {name} · {v.count === 1 ? "1 order" : `${v.count} orders`}
              </div>
              <div className="text-[13px] font-bold" style={{ color: v.unpaid ? "#B4601C" : "#DC2626" }}>
                {v.unpaid ? `${rupee(v.unpaid)} due` : `${rupee(v.total)} paid`}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function CampaignCard({
  card, open, onToggle, onPickCustomer,
}: {
  card: {
    name: string; total: number; due: number;
    /** Empty when the roll-up came from SQL — the card only needs the count. */
    orders: PaymentOrder[];
    orderCount: number;
    customers: { id: string; name: string; count: number; total: number; due: number }[];
  };
  open: boolean;
  onToggle: () => void;
  onPickCustomer: (id: string) => void;
}) {
  const due = card.due > 0;
  return (
    <div className="overflow-hidden rounded-[18px] bg-white shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
      <button type="button" onClick={onToggle} className="flex w-full items-center gap-3 p-4 text-left">
        <span
          className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-[12px]"
          style={{ background: due ? "#FBEEE4" : "#FEF2F2" }}
        >
          <Package className="h-[17px] w-[17px]" strokeWidth={2.2} style={{ color: due ? "#B4601C" : "#DC2626" }} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-bold leading-[1.3] text-[#141A17]">{card.name}</span>
          <span className="mt-[3px] block text-[13px] text-[#7A8A82]">
            {card.customers.length} {card.customers.length === 1 ? "customer" : "customers"} · {card.orderCount}{" "}
            {card.orderCount === 1 ? "order" : "orders"} · {rupee(card.total)} billed
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-[17px] font-extrabold tracking-[-0.01em]" style={{ color: due ? "#B4601C" : "#DC2626" }}>
            {rupee(due ? card.due : card.total)}
          </span>
          <span className="mt-[3px] block text-[11px] font-extrabold tracking-[0.08em]" style={{ color: due ? "#9AA8A1" : "#DC2626" }}>
            {due ? "DUE" : "ALL PAID"}
          </span>
        </span>
        <span
          className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-[8px] bg-[#F4F6F4] transition-transform duration-[220ms]"
          style={{ transform: open ? "rotate(180deg)" : "rotate(0deg)" }}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#54655C" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 9.5 12 15.5 18 9.5" />
          </svg>
        </span>
      </button>
      {open &&
        card.customers.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => onPickCustomer(c.id)}
            className="flex w-full items-center gap-3 border-t border-[#EEF1EF] px-4 py-[13px] text-left"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-bold text-[#141A17]">{c.name}</span>
              <span className="mt-0.5 block text-[12px] text-[#7A8A82]">
                {c.count === 1 ? "1 order" : `${c.count} orders`} · {rupee(c.total)}
              </span>
            </span>
            <span className="shrink-0 text-[14px] font-extrabold" style={{ color: c.due ? "#B4601C" : "#DC2626" }}>
              {c.due ? `${rupee(c.due)} due` : "Paid"}
            </span>
            <Chevron />
          </button>
        ))}
    </div>
  );
}

function Chevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#C4CDC8" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      <path d="M9 5.5 15.5 12 9 18.5" />
    </svg>
  );
}

/* ---------- customer sheet ---------- */

function CustomerSheet({
  row, orders, scopeLabel, paidOf, rangeLabel, today, busy, settleNote,
  onMarkPaid, onMarkAll, onInvoice, onStatement,
}: {
  row: CustRow;
  orders: PaymentOrder[];
  /**
   * The campaign this sheet is limited to, when it was opened from a campaign
   * card. Null means the whole range. Every figure below already comes from
   * `orders`, so naming it here is what stops the totals looking wrong.
   */
  scopeLabel: string | null;
  paidOf: (o: PaymentOrder) => PayMode | null;
  rangeLabel: string;
  today: string;
  busy: boolean;
  /** What the server refused on the last sweep, or null. */
  settleNote: string | null;
  onMarkPaid: (orderId: string, method: PayMode | null) => void;
  onMarkAll: (method: PayMode, throughDate: string) => void;
  onInvoice: (o: PaymentOrder) => void;
  onStatement: () => void;
}) {
  const total = orders.reduce((s, o) => s + o.amount, 0);
  /**
   * The cycle being closed. Defaults to the end of the last CLOSED cycle, not to
   * today: this sheet lists the last 30 days ending today, so a sweep with no
   * cutoff also settled the cycle still running — closing last week on a Monday
   * marked that Monday's order paid before it had even gone out.
   *
   * `customer_type` comes from the orders' own term snapshot, so a Weekly
   * customer gets last Sunday and a Monthly one gets the end of last month. It
   * stays editable: closing a cycle late, or early by agreement, is a real thing
   * the admin does, and it should be a visible choice rather than a hidden bound.
   */
  const term = orders[0]?.customer_type;
  /**
   * Derived, not frozen in state: a sheet opened from a campaign card mounts
   * before its orders arrive, so the term is unknown for the first render. An
   * initial-state default would have stuck at "today" — the widest possible
   * sweep — for exactly that flow. Only an explicit choice overrides it.
   */
  const [chosenThrough, setChosenThrough] = useState<string | null>(null);
  const throughDate =
    chosenThrough ??
    lastClosedCycleEnd(
      term === "Weekly" ? "weekly" : term === "Monthly" ? "monthly" : null,
      today,
    );
  const unpaidOrders = orders.filter((o) => !paidOf(o));
  const unpaid = unpaidOrders.reduce((s, o) => s + o.amount, 0);
  /** Unpaid and inside the cycle being closed — what a sweep will actually take. */
  const inCutoff = unpaidOrders.filter((o) => o.meal_date <= throughDate);
  /** Unpaid but after it: the running cycle, not billed yet. */
  const afterCutoff = unpaidOrders.filter((o) => o.meal_date > throughDate);
  const willSettle = inCutoff.reduce((s, o) => s + o.amount, 0);
  const leftOnTab = afterCutoff.reduce((s, o) => s + o.amount, 0);
  const afterCutoffIds = new Set(afterCutoff.map((o) => o.id));
  // "Mark all paid" used to assume UPI silently, which quietly mis-recorded every
  // cash settlement. It now opens this chooser instead — the same UPI/Cash pair
  // the per-order rows offer, so the method is always a deliberate answer.
  const [askMethod, setAskMethod] = useState(false);
  // Grouped by campaign (Day view: a single ORDERS group).
  const groups = useMemo(() => {
    const m = new Map<string, PaymentOrder[]>();
    for (const o of orders) {
      const k = o.campaign.toUpperCase();
      const a = m.get(k) ?? [];
      a.push(o);
      m.set(k, a);
    }
    return [...m.entries()];
  }, [orders]);

  return (
    <div>
      <div className="flex items-start gap-3">
        <span className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-[14px] bg-[#FEF2F2] text-[18px] font-extrabold text-[#DC2626]">
          {row.name.trim()[0]?.toUpperCase() ?? "?"}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[20px] font-extrabold leading-[1.25] tracking-[-0.02em] text-[#141A17]">{row.name}</div>
          <div className="mt-1 text-[13px] text-[#7A8A82]">
            {row.phone} · {scopeLabel ?? row.campaign} ·{" "}
            {orders[0]?.customer_type ?? "Per order"}
          </div>
        </div>
        <a href={`tel:+91${row.phone}`} aria-label={`Call ${row.name}`} className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-full bg-[#DC2626] hover:bg-[#B91C1C]">
          <Phone className="h-[18px] w-[18px] text-white" strokeWidth={2.2} />
        </a>
      </div>

      <div className="mt-[18px] flex gap-3 rounded-[16px] bg-[#F7F9F8] px-[18px] py-[15px]">
        <Figure label="Total" value={rupee(total)} color="#141A17" />
        <div className="w-px bg-[#E7EBE9]" />
        <Figure label="Unpaid" value={rupee(unpaid)} color={unpaid ? "#B4601C" : "#DC2626"} />
        <div className="w-px bg-[#E7EBE9]" />
        <Figure label="Orders" value={String(orders.length)} color="#141A17" />
      </div>

      {/* The cutoff, and what it does to the sweep — shown BEFORE the tap, so the
          admin never has to discover it from the result. */}
      {unpaid > 0 && (
        <div className="mt-3 rounded-[16px] border border-[#E3E8E5] bg-white p-3.5">
          <label
            htmlFor="settle-through"
            className="text-[12px] font-bold tracking-[0.12em] text-[#7A8A82]"
          >
            SETTLE UP TO
          </label>
          <div className="mt-2 flex items-center gap-2.5">
            <input
              id="settle-through"
              type="date"
              value={throughDate}
              max={today}
              onChange={(e) => e.target.value && setChosenThrough(e.target.value)}
              className="h-[42px] flex-1 rounded-[12px] border border-[#E3E8E5] bg-white px-3 text-[14px] font-semibold text-[#141A17]"
            />
            {term && (
              <span className="shrink-0 rounded-full bg-[#FEF2F2] px-2.5 py-1 text-[11px] font-extrabold tracking-[0.06em] text-[#DC2626]">
                {term === "Weekly" || term === "Monthly" ? "LAST CLOSED CYCLE" : "PER ORDER"}
              </span>
            )}
          </div>
          <div className="mt-3 flex gap-3 border-t border-[#EEF1EF] pt-3">
            <Figure label="Will settle" value={rupee(willSettle)} color="#DC2626" />
            <div className="w-px bg-[#E7EBE9]" />
            <Figure
              label="Left on tab"
              value={rupee(leftOnTab)}
              color={leftOnTab ? "#B4601C" : "#7A8A82"}
            />
          </div>
          {afterCutoff.length > 0 && (
            <p className="mt-2.5 text-[12px] leading-snug text-[#7A8A82]">
              {afterCutoff.length === 1 ? "1 order is" : `${afterCutoff.length} orders are`} in
              the cycle still running and will not be settled.
            </p>
          )}
        </div>
      )}

      <div className="mt-3.5 flex gap-2.5">
        <button
          type="button"
          onClick={onStatement}
          className="flex h-[50px] flex-1 items-center justify-center gap-2 rounded-[14px] bg-[#DC2626] text-[15px] font-bold text-white hover:bg-[#B91C1C]"
        >
          <WhatsAppGlyph />
          Send statement
        </button>
        {willSettle > 0 && (
          <button
            type="button"
            onClick={() => setAskMethod((v) => !v)}
            disabled={busy}
            className="flex h-[50px] flex-1 items-center justify-center rounded-[14px] bg-[#141A17] text-[15px] font-bold text-white disabled:opacity-60"
          >
            {/* "all" means all of what this sheet lists up to the cutoff. Say so
                when that is one campaign rather than the customer's history. */}
            {scopeLabel
              ? `Mark ${inCutoff.length === 1 ? "it" : "these"} paid`
              : "Mark all paid"}
          </button>
        )}
      </div>
      {scopeLabel && (
        <p className="mt-2.5 text-[12px] leading-snug text-[#7A8A82]">
          {scopeLabel} only — this customer&apos;s other campaigns are untouched.
        </p>
      )}
      {/* The server has the last word on what may be settled, and this is how the
          admin finds out it disagreed with the screen. */}
      {settleNote && (
        <p className="mt-2.5 rounded-[12px] bg-[#FBEEE4] px-3.5 py-2.5 text-[13px] font-semibold leading-snug text-[#B4601C]">
          {settleNote}
        </p>
      )}

      {willSettle > 0 && askMethod && (
        <div className="mt-2.5 rounded-[16px] border border-[#E3E8E5] bg-[#F7F9F8] p-3.5">
          <div className="flex items-baseline justify-between gap-2.5">
            <div className="text-[14px] font-bold text-[#141A17]">
              How was {rupee(willSettle)} paid?
            </div>
            <button
              type="button"
              onClick={() => setAskMethod(false)}
              className="shrink-0 text-[13px] font-bold text-[#7A8A82]"
            >
              Cancel
            </button>
          </div>
          <div className="mt-1 text-[13px] text-[#7A8A82]">
            {inCutoff.length === 1 ? "1 unpaid order" : `${inCutoff.length} unpaid orders`}{" "}
            up to {shortDate(throughDate)} will be marked paid.
            {afterCutoff.length > 0 &&
              ` ${afterCutoff.length === 1 ? "1 later order stays" : `${afterCutoff.length} later orders stay`} on the tab.`}
          </div>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => { setAskMethod(false); onMarkAll("UPI", throughDate); }}
              disabled={busy}
              className="flex h-[46px] flex-1 items-center justify-center gap-[7px] rounded-[13px] bg-[#DC2626] text-[14px] font-bold text-white hover:bg-[#B91C1C] disabled:opacity-60"
            >
              <Check className="h-[15px] w-[15px]" strokeWidth={3} /> All paid — UPI
            </button>
            <button
              type="button"
              onClick={() => { setAskMethod(false); onMarkAll("Cash", throughDate); }}
              disabled={busy}
              className="flex h-[46px] flex-1 items-center justify-center gap-[7px] rounded-[13px] border border-[#DC2626] bg-white text-[14px] font-bold text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-60"
            >
              <Check className="h-[15px] w-[15px]" strokeWidth={3} /> All paid — Cash
            </button>
          </div>
        </div>
      )}

      {/* All the customer's orders in the range, regardless of the Paid/Unpaid tab. */}
      <div className="mt-[22px] flex flex-col gap-[18px]">
        {groups.map(([name, list]) => {
          const gDue = list.filter((o) => !paidOf(o)).reduce((s, o) => s + o.amount, 0);
          const gTotal = list.reduce((s, o) => s + o.amount, 0);
          return (
            <div key={name}>
              <div className="flex items-baseline justify-between gap-2.5">
                <div className="text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">{name}</div>
                <div className="text-[13px] font-extrabold" style={{ color: gDue ? "#B4601C" : "#DC2626" }}>
                  {gDue ? `${rupee(gDue)} due` : `${rupee(gTotal)} settled`}
                </div>
              </div>
              <div className="mt-3 flex flex-col gap-2.5">
                {list.map((o) => {
                  const how = paidOf(o);
                  // Belongs to the cycle still running. Kept on screen and
                  // labelled rather than hidden — the admin needs to see that it
                  // exists and that the sweep is deliberately leaving it.
                  const running = afterCutoffIds.has(o.id);
                  return (
                    <div
                      key={o.id}
                      className="rounded-[16px] border p-4"
                      style={{
                        borderColor: running ? "#E8D9C6" : "#E3E8E5",
                        background: how ? "#FBFCFB" : running ? "#FFFDF9" : "#fff",
                      }}
                    >
                      <div className="flex items-baseline justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[14px] font-bold text-[#141A17]">{shortDate(o.meal_date)}</span>
                          <span className="text-[14px] text-[#7A8A82]">{o.slot}</span>
                          <span
                            className="rounded-full px-2 py-[3px] text-[11px] font-extrabold tracking-[0.06em]"
                            style={{
                              background: o.mode === "UPI" ? "#EAF1FB" : "#FBEEE4",
                              color: o.mode === "UPI" ? "#28518F" : "#B4601C",
                            }}
                          >
                            {o.mode}
                          </span>
                          {running && (
                            <span className="rounded-full bg-[#FBEEE4] px-2 py-[3px] text-[11px] font-extrabold tracking-[0.06em] text-[#B4601C]">
                              CURRENT CYCLE
                            </span>
                          )}
                        </div>
                        <div className="text-[17px] font-extrabold tracking-[-0.01em] text-[#141A17]">{rupee(o.amount)}</div>
                      </div>
                      <div className="mt-2 text-[14px] leading-[1.45] text-[#54655C]">{o.items}</div>
                      {running && !how && (
                        <div className="mt-2 text-[12px] font-semibold text-[#B4601C]">
                          Not billed yet — stays on the tab until this cycle closes.
                        </div>
                      )}

                      {how ? (
                        <div className="mt-3.5 flex items-center gap-2.5 rounded-[13px] bg-[#FEF2F2] px-3.5 py-3">
                          <Check className="h-[15px] w-[15px] shrink-0 text-[#DC2626]" strokeWidth={3.2} />
                          <div className="flex-1 text-[14px] font-bold text-[#DC2626]">Paid · {how}</div>
                          <button type="button" onClick={() => onMarkPaid(o.id, null)} disabled={busy} className="text-[13px] font-bold text-[#7A8A82]">
                            Undo
                          </button>
                        </div>
                      ) : (
                        <div className="mt-3.5 flex gap-2">
                          <button
                            type="button"
                            onClick={() => onMarkPaid(o.id, "UPI")}
                            disabled={busy}
                            className="flex h-[46px] flex-1 items-center justify-center gap-[7px] rounded-[13px] bg-[#DC2626] text-[14px] font-bold text-white hover:bg-[#B91C1C] disabled:opacity-60"
                          >
                            <Check className="h-[15px] w-[15px]" strokeWidth={3} /> Paid — UPI
                          </button>
                          <button
                            type="button"
                            onClick={() => onMarkPaid(o.id, "Cash")}
                            disabled={busy}
                            className="flex h-[46px] flex-1 items-center justify-center gap-[7px] rounded-[13px] border border-[#DC2626] bg-white text-[14px] font-bold text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-60"
                          >
                            <Check className="h-[15px] w-[15px]" strokeWidth={3} /> Paid — Cash
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => onInvoice(o)}
                        className="mt-2.5 flex h-[42px] w-full items-center justify-center gap-[7px] rounded-[12px] border border-[#E3E8E5] bg-white text-[13px] font-bold text-[#141A17] hover:bg-[#F4F6F4]"
                      >
                        Invoice
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Figure({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="flex-1">
      <div className="text-[12px] text-[#7A8A82]">{label}</div>
      <div className="mt-[3px] text-[21px] font-extrabold tracking-[-0.02em]" style={{ color }}>{value}</div>
    </div>
  );
}
function WhatsAppGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 11.5a8.4 8.4 0 0 1-12.4 7.4L3 20.5l1.7-5.4A8.5 8.5 0 1 1 21 11.5Z" />
    </svg>
  );
}

/* ---------- invoice ---------- */

function InvoiceSheet({ order, paid, onShare }: { order: PaymentOrder; paid: PayMode | null; onShare: () => void }) {
  const no = invoiceNo(order);
  return (
    <div>
      <div className="rounded-[18px] border border-[#E3E8E5] p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[17px] font-extrabold tracking-[-0.01em] text-[#141A17]">Food X</div>
            <div className="mt-0.5 text-[12px] text-[#7A8A82]">Home kitchen · Chennai</div>
          </div>
          <div className="text-right">
            <div className="text-[11px] font-bold tracking-[0.1em] text-[#7A8A82]">INVOICE</div>
            <div className="mt-[3px] text-[13px] font-bold text-[#141A17]">{no}</div>
          </div>
        </div>
        <div className="my-4 h-px bg-[#EEF1EF]" />
        <div className="text-[13px] text-[#7A8A82]">Billed to</div>
        <div className="mt-[3px] text-[16px] font-bold text-[#141A17]">{order.customer_name}</div>
        <div className="mt-0.5 text-[13px] text-[#7A8A82]">
          {order.customer_phone} · {shortDate(order.meal_date)} · {order.slot}
        </div>
        <div className="my-4 h-px bg-[#EEF1EF]" />
        <div className="flex justify-between gap-3">
          <div className="flex-1 text-[15px] leading-[1.4] text-[#141A17]">{order.items}</div>
          <div className="text-[15px] font-bold text-[#141A17]">{rupee(order.amount)}</div>
        </div>
        <div className="mt-4 flex justify-between border-t border-[#EEF1EF] pt-3.5 text-[19px] font-extrabold text-[#141A17]">
          <span>Total</span>
          <span>{rupee(order.amount)}</span>
        </div>
        <div
          className="mt-3.5 rounded-[10px] py-[9px] text-center text-[13px] font-extrabold tracking-[0.08em]"
          style={{ background: paid ? "#FEF2F2" : "#FBEEE4", color: paid ? "#DC2626" : "#8F4A12" }}
        >
          {paid ? `Paid — ${paid}` : "Payment pending"}
        </div>
      </div>
      <div className="mt-4 flex gap-2.5">
        <button type="button" className="flex h-[52px] flex-1 items-center justify-center gap-2 rounded-[15px] border border-[#E3E8E5] bg-white text-[15px] font-bold text-[#141A17] hover:bg-[#F4F6F4]">
          <Download className="h-4 w-4" strokeWidth={2.2} /> Download
        </button>
        <button type="button" onClick={onShare} className="flex h-[52px] flex-1 items-center justify-center gap-2 rounded-[15px] bg-[#DC2626] text-[15px] font-bold text-white hover:bg-[#B91C1C]">
          <WhatsAppGlyph /> Send on WhatsApp
        </button>
      </div>
    </div>
  );
}

/* ---------- WhatsApp share ---------- */

function ShareSheet({
  customer, order, orders, paidOf, rangeLabel,
}: {
  customer: CustRow;
  order: PaymentOrder | null;
  orders: PaymentOrder[];
  paidOf: (o: PaymentOrder) => PayMode | null;
  rangeLabel: string;
}) {
  const isStatement = !order;
  // Only bills still due go in a statement or reminder; settled campaigns are
  // listed in the thank-you note alone. See lib/billing/statement.ts.
  const { due: unpaid, dueLines, allLines } = useMemo(
    () => buildStatement(orders, (o) => !!paidOf(o)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orders],
  );
  const [template, setTemplate] = useState(isStatement ? (unpaid ? "Reminder" : "Statement") : "Invoice");
  const chips = isStatement ? ["Statement", "Reminder", "Thank you"] : ["Invoice", "Reminder", "Thank you"];

  const periodWord = rangeLabel;

  const message =
    isStatement
      ? template === "Reminder"
        ? `Hello ${customer.name},\n\nA gentle reminder — ${rupee(unpaid)} is pending for ${periodWord}:\n\n${dueLines}\n\nYou can pay by UPI, or hand cash to our delivery partner. Thank you!`
        : template === "Thank you"
          ? `Hello ${customer.name},\n\nThank you — your account for ${periodWord} is fully settled.\n\n${allLines}\n\nThe statement is attached. — Food X`
          : unpaid > 0
            ? `Hello ${customer.name},\n\nYour Food X statement for ${periodWord} — bills still due:\n\n${dueLines}\n\nTotal due ${rupee(unpaid)}\n\nThe full statement is attached.`
            : `Hello ${customer.name},\n\nYour Food X statement for ${periodWord}: nothing is due. Thank you!`
      : template === "Reminder"
        ? `Hello ${customer.name},\n\nA gentle reminder — ${rupee(order!.amount)} is pending for your order on ${shortDate(order!.meal_date)}.\n\nYou can pay by UPI, or hand cash to our delivery partner. Thank you!`
        : template === "Thank you"
          ? `Hello ${customer.name},\n\nWe have received ${rupee(order!.amount)} for your order on ${shortDate(order!.meal_date)}. Thank you!\n\nYour invoice is attached. — Food X`
          : `Hello ${customer.name},\n\nHere is your Food X invoice for ${shortDate(order!.meal_date)} — ${rupee(order!.amount)} for ${order!.items}.\n\nInvoice: ${invoiceNo(order!)}\nThank you for ordering with us.`;

  const waHref = `https://wa.me/91${customer.phone.replace(/\D/g, "")}?text=${encodeURIComponent(message)}`;

  return (
    <div>
      <div className="text-[20px] font-extrabold tracking-[-0.02em] text-[#141A17]">
        {isStatement ? "Send statement" : "Send on WhatsApp"}
      </div>
      <div className="mt-1.5 text-[14px] text-[#7A8A82]">To {customer.name} · {customer.phone}</div>

      <div className="no-scrollbar mt-4 flex gap-2 overflow-x-auto">
        {chips.map((t) => {
          const on = template === t;
          return (
            <button
              key={t}
              type="button"
              onClick={() => setTemplate(t)}
              className="shrink-0 rounded-full border px-3.5 py-[9px] text-[13px] font-bold"
              style={{ borderColor: on ? "#DC2626" : "#E3E8E5", background: on ? "#DC2626" : "#fff", color: on ? "#fff" : "#54655C" }}
            >
              {t}
            </button>
          );
        })}
      </div>

      <div className="mt-3.5 rounded-[18px] rounded-bl-[6px] bg-[#FEF2F2] p-4">
        <div className="whitespace-pre-line text-[15px] leading-[1.55] text-[#141A17]">{message}</div>
        <div className="mt-2 text-right text-[11px] text-[#7A8A82]">
          {isStatement ? "Statement PDF will be attached" : "Invoice PDF will be attached"}
        </div>
      </div>

      <a
        href={waHref}
        target="_blank"
        rel="noreferrer"
        className="mt-[18px] flex h-[54px] w-full items-center justify-center gap-2.5 rounded-[16px] bg-[#DC2626] text-[16px] font-bold text-white hover:bg-[#B91C1C]"
      >
        <WhatsAppGlyph /> Open WhatsApp
      </a>
    </div>
  );
}

/* ---------- drivers ---------- */

type DrvRow = {
  id: string; name: string; phone: string;
  cash: number; upi: number; handed: number; pending: number;
  orders: PaymentOrder[]; days: Set<string>; receipts: HandoverRow[]; lastReason: string | null;
};

type DriverStage = "all" | "collected" | "handed" | "confirmed";

const STAGE_CHIPS: { key: DriverStage; label: string }[] = [
  { key: "all", label: "All" },
  { key: "collected", label: "Collected" },
  { key: "handed", label: "Handed over" },
  { key: "confirmed", label: "Confirmed" },
];

/**
 * A driver's progress counted in ROUNDS, because that is the unit the chain
 * actually moves in: a rider hands over one day's cash and that day gets signed
 * off. A 30-day card that asked "is every rupee of the month back?" answered no
 * for every driver, so the Handed dot stayed grey while a dozen finished days
 * sat waiting to be confirmed.
 */
function driverProgress(d: DrvRow): {
  days: { collected: number; handed: number; confirmed: number };
  /** Receipts on days whose cash has fully come back — the confirmable ones. */
  confirmable: HandoverRow[];
  confirmableTotal: number;
} {
  const cashByDay = new Map<string, number>();
  for (const o of d.orders) {
    cashByDay.set(o.meal_date, (cashByDay.get(o.meal_date) ?? 0) + o.cash_paid);
  }
  const handedByDay = new Map<string, number>();
  const receiptsByDay = new Map<string, HandoverRow[]>();
  for (const h of d.receipts) {
    handedByDay.set(h.meal_date, (handedByDay.get(h.meal_date) ?? 0) + Number(h.amount));
    receiptsByDay.set(h.meal_date, [...(receiptsByDay.get(h.meal_date) ?? []), h]);
  }

  let handedDays = 0;
  let confirmedDays = 0;
  const confirmable: HandoverRow[] = [];
  for (const [day, cash] of cashByDay) {
    if ((handedByDay.get(day) ?? 0) < cash - 0.01) continue; // still part-owed
    handedDays += 1;
    const rs = receiptsByDay.get(day) ?? [];
    if (rs.length > 0 && rs.every((h) => h.confirmed_at)) confirmedDays += 1;
    else confirmable.push(...rs.filter((h) => !h.confirmed_at));
  }

  return {
    days: { collected: cashByDay.size, handed: handedDays, confirmed: confirmedDays },
    confirmable,
    confirmableTotal: confirmable.reduce((s, h) => s + Number(h.amount), 0),
  };
}

/**
 * The one chip a driver belongs under, picked by what is outstanding rather
 * than by how far they have got — so the list partitions and a driver moves
 * along the chain as the money does:
 *
 *   handed     something is back and waiting on the admin's signature
 *   collected  nothing waiting; they are still holding cash
 *   confirmed  nothing waiting and nothing owed — done
 *
 * Waiting-on-me wins, because that is the only bucket with an action in it. A
 * driver who is part-settled therefore sits under "Handed over" until signed
 * off, then drops back to "Collected" for whatever they still hold.
 */
function driverBucket(d: DrvRow): Exclude<DriverStage, "all"> {
  const p = driverProgress(d);
  if (p.confirmable.length > 0) return "handed";
  if (d.pending > 0.01) return "collected";
  return "confirmed";
}

function DriverRow({
  driver,
  onOpen,
  onConfirm,
  confirming,
}: {
  driver: DrvRow;
  onOpen: () => void;
  /** Confirm the given receipts without opening the sheet. */
  onConfirm: (handoverIds: string[]) => void;
  confirming: boolean;
}) {
  const owes = driver.pending > 0;
  const pct = driver.cash ? Math.round((driver.handed / driver.cash) * 100) : 100;
  const stage = settlementStage(driver.cash, driver.handed, driver.receipts);
  // Dots, counts and the button all read from one place, so the card cannot
  // offer a confirmation its own chain says has not been handed over.
  const progress = driverProgress(driver);
  return (
    <div className="w-full rounded-[18px] bg-white p-4 shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
    <button type="button" onClick={onOpen} className="w-full text-left">
      <div className="flex items-center gap-3">
        <span
          className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-[12px] text-[15px] font-extrabold"
          style={{ background: owes ? "#FBEEE4" : "#FEF2F2", color: owes ? "#B4601C" : "#DC2626" }}
        >
          {driver.name.trim()[0]?.toUpperCase() ?? "?"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-bold leading-[1.3] text-[#141A17]">{driver.name}</span>
          <span className="mt-[3px] block text-[13px] text-[#7A8A82]">
            {driver.orders.length} {driver.orders.length === 1 ? "cash order" : "cash orders"} · {rupee(driver.cash)} collected
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-[17px] font-extrabold tracking-[-0.01em]" style={{ color: owes ? "#B4601C" : "#DC2626" }}>
            {rupee(driver.pending)}
          </span>
          <span className="mt-[3px] block text-[11px] font-extrabold tracking-[0.08em]" style={{ color: owes ? "#9AA8A1" : "#DC2626" }}>
            {owes ? (driver.lastReason ?? "TO RECEIVE").toUpperCase() : "SETTLED"}
          </span>
        </span>
        <Chevron />
      </div>
      <div className="mt-3.5 h-1.5 overflow-hidden rounded-full bg-[#EEF1EF]">
        <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${pct}%`, background: owes ? "#B4601C" : "#DC2626" }} />
      </div>
      <SettlementStages className="mt-3" stage={stage} counts={progress.days} />
    </button>
    {/* The confirmation queue is worked from the list, not one sheet at a time,
        so the action sits on the card that shows the money is waiting. */}
    {progress.confirmable.length > 0 && (
      <button
        type="button"
        onClick={() => onConfirm(progress.confirmable.map((h) => h.id))}
        disabled={confirming}
        className="mt-3 flex h-[42px] w-full items-center justify-center rounded-[12px] border-2 border-[#DC2626] text-[14px] font-bold text-[#DC2626] disabled:opacity-60"
      >
        {confirming
          ? "Confirming…"
          : `Confirm ${rupee(progress.confirmableTotal)} · ${
              new Set(progress.confirmable.map((h) => h.meal_date)).size === 1
                ? "1 settled day"
                : `${new Set(progress.confirmable.map((h) => h.meal_date)).size} settled days`
            }`}
      </button>
    )}
    </div>
  );
}

function DriverSheet({
  driver, date, from, rangeLabel, onDone,
}: { driver: DrvRow; date: string; from: string; rangeLabel: string; onDone: () => void }) {
  const [receive, setReceive] = useState(String(Math.round(driver.pending) || ""));
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  // The third settlement stage. Confirmation is admin-side and belongs here
  // rather than on the delivery screen that recorded the handover.
  const unconfirmed = driver.receipts.filter((h) => !h.confirmed_at);
  async function confirmReceipts() {
    if (!unconfirmed.length || confirming) return;
    setConfirming(true);
    setConfirmError(null);
    const res = await fetch("/api/admin/cash-handovers/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handover_ids: unconfirmed.map((h) => h.id) }),
    });
    const j = await res.json().catch(() => ({}));
    setConfirming(false);
    if (!res.ok) {
      setConfirmError(j.error ?? "Could not confirm those receipts.");
      return;
    }
    onDone();
  }

  const pending = Math.round(driver.pending);
  const recv = parseInt(receive || "0", 10);
  const short = Math.max(0, pending - recv);
  const partial = recv > 0 && short > 0;
  const ready = recv > 0 && recv <= pending && (!partial || !!reason);
  // A handover settles ONE day's round. Over a weekly/monthly view we cannot
  // know which day the money belongs to, so recording is day-scoped only.
  // A handover settles ONE day's round, so it can only be recorded when the
  // range is a single day — otherwise there is no day to attribute it to.
  const canRecord = date === from;

  const cta =
    recv <= 0 ? "Enter the amount received"
      : recv > pending ? "More than pending"
      : !partial ? `Confirm ${rupee(recv)} received — settled`
      : !reason ? "Choose a reason for the shortfall"
      : `Confirm ${rupee(recv)} · ${rupee(short)} still pending`;

  async function confirm() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/admin/cash-handovers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rider_id: driver.id, date, amount: recv, reason: partial ? reason : null }),
    });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(j.error ?? "Could not record the handover.");
      return;
    }
    onDone();
  }

  return (
    <div>
      <div className="flex items-start gap-3">
        <span className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-[14px] bg-[#FEF2F2] text-[18px] font-extrabold text-[#DC2626]">
          {driver.name.trim()[0]?.toUpperCase() ?? "?"}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[20px] font-extrabold leading-[1.25] tracking-[-0.02em] text-[#141A17]">{driver.name}</div>
          <div className="mt-1 text-[13px] text-[#7A8A82]">
            {driver.phone} · {driver.orders.length} {driver.orders.length === 1 ? "cash order" : "cash orders"}
          </div>
        </div>
        <a href={`tel:+91${driver.phone}`} aria-label={`Call ${driver.name}`} className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-full bg-[#DC2626] hover:bg-[#B91C1C]">
          <Phone className="h-[18px] w-[18px] text-white" strokeWidth={2.2} />
        </a>
      </div>

      <div className="mt-[18px] flex gap-3 rounded-[16px] bg-[#F7F9F8] px-[18px] py-[15px]">
        <Figure label="Cash collected" value={rupee(driver.cash)} color="#141A17" />
        <div className="w-px bg-[#E7EBE9]" />
        <Figure label="Handed over" value={rupee(driver.handed)} color="#DC2626" />
        <div className="w-px bg-[#E7EBE9]" />
        <Figure label="Pending" value={rupee(driver.pending)} color={driver.pending ? "#B4601C" : "#DC2626"} />
      </div>

      {driver.pending > 0 && !canRecord && (
        <div className="mt-4 rounded-[16px] bg-[#FBEEE4] px-[18px] py-4 text-[13px] leading-snug text-[#8F4A12]">
          <span className="font-bold">Pick a single day to receive cash.</span> A handover settles one
          day&apos;s round, so over a range there is no single day to record it against.
        </div>
      )}

      {driver.pending > 0 && canRecord && (
        <div className="mt-4 rounded-[18px] bg-[#F7F9F8] p-[18px]">
          <div className="flex items-baseline justify-between">
            <div className="text-[15px] font-bold text-[#141A17]">Receiving now</div>
            <div className="flex items-baseline gap-0.5">
              <span className="text-[18px] font-bold text-[#141A17]">₹</span>
              <span className="text-[30px] font-extrabold leading-none tracking-[-0.03em] text-[#141A17]">{receive || "0"}</span>
            </div>
          </div>
          <div className="mt-3.5 grid grid-cols-3 gap-2">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "del"].map((k) => (
              <button
                key={k}
                type="button"
                onClick={() =>
                  setReceive((cur) => {
                    if (k === "del") return cur.slice(0, -1);
                    if (k === "00") return (cur ? cur + "00" : "0").slice(0, 6);
                    return (cur + k).replace(/^0+(?=\d)/, "").slice(0, 6);
                  })
                }
                className={`grid h-[46px] place-items-center rounded-[12px] text-[19px] font-bold text-[#141A17] ${k === "del" ? "bg-transparent" : "bg-white"}`}
              >
                {k === "del" ? "⌫" : k}
              </button>
            ))}
          </div>
          {partial && (
            <div>
              <div className="mt-4 text-[13px] font-bold text-[#8F4A12]">Why is {rupee(short)} short?</div>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {SHORTFALL_REASONS.map((r) => {
                  const on = reason === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setReason(r)}
                      className="rounded-full border px-3 py-[9px] text-[13px] font-bold"
                      style={{ borderColor: on ? "#B4601C" : "#E3E8E5", background: on ? "#B4601C" : "#fff", color: on ? "#fff" : "#54655C" }}
                    >
                      {r}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {error && <p className="mt-3 text-[13px] font-semibold text-[#B4601C]">{error}</p>}
          <button
            type="button"
            onClick={confirm}
            disabled={!ready || busy}
            className="mt-3.5 flex h-[52px] w-full items-center justify-center rounded-[14px] text-[16px] font-bold"
            style={{ background: ready ? "#141A17" : "#EEF1EF", color: ready ? "#fff" : "#A3AFA9", cursor: ready ? "pointer" : "default" }}
          >
            {busy ? "Recording…" : cta}
          </button>
          {recv !== pending && (
            <button
              type="button"
              onClick={() => { setReceive(String(pending)); setReason(null); }}
              className="mt-3 w-full text-center text-[13px] font-bold text-[#DC2626]"
            >
              Use full {rupee(driver.pending)}
            </button>
          )}
        </div>
      )}

      <SettlementStages
        className="mt-4"
        stage={settlementStage(driver.cash, driver.handed, driver.receipts)}
      />

      {driver.receipts.length > 0 && (
        <div>
          <div className="mt-6 text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">RECEIVED FROM THIS DRIVER</div>
          {driver.receipts.map((h) => (
            <div key={h.id} className="flex items-center gap-3 border-b border-[#EEF1EF] py-[13px]">
              <span
                className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full"
                style={{ background: h.confirmed_at ? "#DC2626" : "#FEF2F2" }}
              >
                <Check
                  className="h-[15px] w-[15px]"
                  strokeWidth={3.2}
                  style={{ color: h.confirmed_at ? "#fff" : "#DC2626" }}
                />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-bold text-[#141A17]">{rupee(Number(h.amount))}</div>
                <div className="mt-0.5 text-[13px]" style={{ color: h.reason ? "#B4601C" : "#7A8A82" }}>
                  {h.reason ? h.reason + (h.note ? ` · ${h.note}` : "") : h.note || "Full amount"}
                </div>
                <div className="mt-0.5 text-[12px] text-[#9AA8A1]">
                  {shortDate(h.meal_date)}
                  {h.method ? ` · by ${h.method === "cash" ? "cash" : "UPI"}` : ""} ·{" "}
                  {h.confirmed_at ? `confirmed by ${h.confirmed_by ?? "admin"}` : "not confirmed"}
                </div>
              </div>
              <div className="shrink-0 text-[13px] text-[#7A8A82]">
                {new Date(h.received_at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true })}
              </div>
            </div>
          ))}
          {unconfirmed.length > 0 && (
            <>
              {confirmError && (
                <p className="mt-3 text-[13px] font-semibold text-[#B4601C]">{confirmError}</p>
              )}
              <button
                type="button"
                onClick={confirmReceipts}
                disabled={confirming}
                className="mt-3.5 flex h-[48px] w-full items-center justify-center rounded-[14px] border-2 border-[#DC2626] text-[15px] font-bold text-[#DC2626] disabled:opacity-60"
              >
                {confirming
                  ? "Confirming…"
                  : `Confirm ${unconfirmed.length === 1 ? "this receipt" : `all ${unconfirmed.length} receipts`} · ${rupee(
                      unconfirmed.reduce((s, h) => s + Number(h.amount), 0),
                    )}`}
              </button>
            </>
          )}
        </div>
      )}

      <div className="mt-6 text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">CASH ORDERS</div>
      <div className="mt-3 flex flex-col gap-2.5">
        {driver.orders.map((o) => (
          <div key={o.id} className="rounded-[14px] border border-[#E7EBE9] p-3.5">
            <div className="flex items-baseline justify-between gap-2.5">
              <div className="min-w-0 truncate text-[15px] font-bold text-[#141A17]">{o.customer_name}</div>
              <div className="shrink-0 text-[16px] font-extrabold text-[#141A17]">{rupee(o.cash_paid)}</div>
            </div>
            <div className="mt-[5px] text-[12px] text-[#7A8A82]">
              {shortDate(o.meal_date)} · {o.slot} · {o.campaign}
            </div>
          </div>
        ))}
        {driver.orders.length === 0 && (
          <div className="py-4 text-center text-[13px] text-[#9AA8A1]">No cash orders — everything was paid online.</div>
        )}
      </div>
    </div>
  );
}

/* ---------- export ---------- */

function ExportSheet({
  isDrv, isRev, from, to, rangeLabel, tab, campaign, mode, ctype, query, total, rowCount, onChangeFilters,
}: {
  isDrv: boolean; isRev: boolean; from: string; to: string; rangeLabel: string; tab: Tab;
  campaign: string; mode: string; ctype: string; query: string;
  total: number; rowCount: number; onChangeFilters: () => void;
}) {
  const [format, setFormat] = useState("CSV");
  const [incl, setIncl] = useState({ summary: true, orders: true, status: true, contacts: false });

  const chips = [
    rangeLabel,
    tab === "all" ? "All statuses" : tab === "paid" ? "Paid only" : "Unpaid only",
    campaign === "All" ? "All campaigns" : campaign,
    mode === "All" ? "Cash + UPI" : `${mode} only`,
    ctype === "All" ? "All customer types" : ctypeLabel(ctype),
    query ? `Search: ${query}` : null,
    isDrv ? `${rowCount} drivers` : isRev ? "aggregates" : `${rowCount} customers`,
  ].filter(Boolean) as string[];

  // Customer payments export carries the screen's own filters and the Include
  // choices below, so the file is what the admin sees, not an all-time dump.
  const qs = new URLSearchParams({ from, to });
  if (isDrv) qs.set("report", "riders");
  else if (isRev) qs.set("report", "summary");
  else {
    qs.set("report", "payments");
    qs.set("tab", tab);
    qs.set("mode", mode);
    qs.set("campaign", campaign);
    qs.set("ctype", ctype);
    if (query) qs.set("q", query);
    qs.set("summary", incl.summary ? "1" : "0");
    qs.set("orders", incl.orders ? "1" : "0");
    qs.set("status", incl.status ? "1" : "0");
    qs.set("contacts", incl.contacts ? "1" : "0");
  }
  const href = `/api/admin/payments/export?${qs.toString()}`;

  return (
    <div>
      <div className="text-[20px] font-extrabold tracking-[-0.02em] text-[#141A17]">Export report</div>
      <div className="mt-1.5 text-[14px] text-[#7A8A82]">
        {isDrv ? "Driver handovers" : isRev ? "Revenue summary" : "Customer payments"} ·{" "}
        {rangeLabel}
      </div>

      <div className="mt-4 rounded-[16px] bg-[#F7F9F8] px-[18px] py-4">
        <div className="flex items-center justify-between">
          <div className="text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">FILTERS APPLIED</div>
          <button type="button" onClick={onChangeFilters} className="text-[13px] font-bold text-[#DC2626]">Change</button>
        </div>
        <div className="mt-3 flex flex-wrap gap-[7px]">
          {chips.map((c) => (
            <span key={c} className="rounded-full border border-[#E3E8E5] bg-white px-3 py-[7px] text-[12px] font-bold text-[#54655C]">
              {c}
            </span>
          ))}
        </div>
        <div className="mt-3.5 flex justify-between border-t border-[#E7EBE9] pt-3.5 text-[14px]">
          <span className="text-[#7A8A82]">Total in this report</span>
          <span className="font-extrabold text-[#141A17]">{rupee(total)}</span>
        </div>
      </div>

      <div className="mt-[22px] text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">FORMAT</div>
      <div className="mt-[11px] flex gap-2">
        {[
          { key: "CSV", sub: "Raw rows", ready: true },
          { key: "PDF", sub: "Not built yet", ready: false },
          { key: "Excel", sub: "Not built yet", ready: false },
        ].map((f) => {
          const on = format === f.key;
          return (
            <button
              key={f.key}
              type="button"
              disabled={!f.ready}
              onClick={() => setFormat(f.key)}
              className="flex-1 rounded-[14px] border px-2 py-[13px] text-center disabled:opacity-45"
              style={{ borderColor: on ? "#DC2626" : "#E3E8E5", background: on ? "#DC2626" : "#fff" }}
            >
              <div className="text-[15px] font-bold" style={{ color: on ? "#fff" : "#141A17" }}>{f.key}</div>
              <div className="mt-[3px] text-[11px] font-semibold" style={{ color: on ? "rgba(255,255,255,.75)" : "#7A8A82" }}>{f.sub}</div>
            </button>
          );
        })}
      </div>

      <div className="mt-[22px] text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">INCLUDE</div>
      <div className="mt-[11px] flex flex-col gap-2">
        {([
          { key: "summary", label: "Summary totals", sub: "Revenue, collected, pending" },
          { key: "orders", label: "Order lines", sub: "One row per order with items" },
          { key: "status", label: "Payment status & mode", sub: "Paid / unpaid, cash or UPI" },
          { key: "contacts", label: "Customer phone numbers", sub: "Only if you need to follow up" },
        ] as const).map((i) => {
          const on = incl[i.key];
          return (
            <button
              key={i.key}
              type="button"
              onClick={() => setIncl((p) => ({ ...p, [i.key]: !p[i.key] }))}
              className="flex items-center gap-3 rounded-[14px] border px-3.5 py-[13px] text-left"
              style={{ borderColor: on ? "#DC2626" : "#E7EBE9", background: on ? "#FEF2F2" : "#fff" }}
            >
              <span
                className="grid h-5 w-5 shrink-0 place-items-center rounded-[6px]"
                style={{ border: on ? "none" : "2px solid #D5DEDA", background: on ? "#DC2626" : "#fff" }}
              >
                {on && <Check className="h-3 w-3 text-white" strokeWidth={3.6} />}
              </span>
              <span className="flex-1">
                <span className="block text-[15px] font-bold text-[#141A17]">{i.label}</span>
                <span className="mt-0.5 block text-[12px] text-[#7A8A82]">{i.sub}</span>
              </span>
            </button>
          );
        })}
      </div>

      <a
        href={href}
        className="mt-[22px] flex h-[54px] w-full items-center justify-center gap-2.5 rounded-[16px] bg-[#141A17] text-[16px] font-bold text-white hover:bg-black"
      >
        <Download className="h-[17px] w-[17px]" strokeWidth={2.3} />
        Download CSV · {isDrv ? "driver report" : isRev ? "revenue report" : "payments report"}
      </a>
    </div>
  );
}

/* ---------- revenue tab ---------- */

type RevData = {
  total: number;
  rawTotal: number;
  upiIn: number;
  cashIn: number;
  dueOut: number;
  plans: { key: string; label: string; customers: number; orders: number; total: number; paid: number; due: number }[];
  campaigns: { name: string; total: number; due: number; orders: number; customers: number }[];
  customers: { id: string; name: string; type: string; orders: number; total: number; due: number }[];
};

function RevenueTab({
  rev, rangeLabel, today, campQuery, onCampQuery, topQuery, onTopQuery, onSlice, onCustomer,
}: {
  rev: RevData;
  rangeLabel: string;
  today: string;
  campQuery: string;
  onCampQuery: (v: string) => void;
  topQuery: string;
  onTopQuery: (v: string) => void;
  onSlice: (s: Slice) => void;
  onCustomer: (id: string) => void;
}) {
  const pct = (v: number) => `${Math.round((v / rev.total) * 100)}%`;
  const width = (v: number) => `${(v / rev.total) * 100}%`;

  const campaigns = rev.campaigns.filter(
    (c) => !campQuery.trim() || c.name.toLowerCase().includes(campQuery.trim().toLowerCase()),
  );
  const tops = rev.customers
    .filter((c) => !topQuery.trim() || c.name.toLowerCase().includes(topQuery.trim().toLowerCase()))
    .slice(0, topQuery.trim() ? 20 : 6);

  return (
    <div className="flex flex-col gap-3.5">
      {/* Range presets. These set the same date range the picker beside the
          filter icon does — one piece of state, two ways to reach it. */}
      <div className="flex gap-[5px] rounded-[14px] bg-[#E9EDEB] p-[5px]">
        {RANGE_PRESETS.map((r) => {
          const on = rangeLabel === r.label;
          return (
            <a
              key={r.label}
              href={r.href(today)}
              className={`min-w-0 flex-1 rounded-[11px] px-1 pb-2.5 pt-[9px] text-center ${
                on ? "bg-white shadow-[0_1px_3px_rgba(16,32,24,0.1)]" : ""
              }`}
            >
              <div className={`text-[14px] font-bold ${on ? "text-[#141A17]" : "text-[#7A8A82]"}`}>{r.short}</div>
              <div className="mt-0.5 truncate text-[10px] font-semibold" style={{ color: on ? "#7A8A82" : "#9AA8A1" }}>
                {r.sub}
              </div>
            </a>
          );
        })}
      </div>

      {/* Card 1 — how the money came in */}
      <RevCard eyebrow="HOW THE MONEY CAME IN" meta={`${rupee(rev.upiIn + rev.cashIn)} in`} metaGreen>
        <div className="mt-3.5 flex h-3 overflow-hidden rounded-full bg-[#EEF1EF]">
          <div className="transition-[width] duration-300" style={{ width: width(rev.upiIn), background: "#DC2626" }} />
          <div className="transition-[width] duration-300" style={{ width: width(rev.cashIn), background: "#FCA5A5" }} />
          <div className="transition-[width] duration-300" style={{ width: width(rev.dueOut), background: "#E8A56A" }} />
        </div>
        <div className="mt-1.5 flex flex-col">
          {[
            { label: "Paid by UPI", color: "#DC2626", amount: rev.upiIn, sub: "straight to the account", slice: { kind: "mode" as const, value: "UPI", title: "Paid by UPI" } },
            { label: "Paid by cash", color: "#FCA5A5", amount: rev.cashIn, sub: "collected by drivers", slice: { kind: "mode" as const, value: "Cash", title: "Paid by cash" } },
            { label: "Still unpaid", color: "#E8A56A", amount: rev.dueOut, sub: "to collect from customers", slice: { kind: "unpaid" as const, title: "Still unpaid" } },
          ].map((m) => (
            <button
              key={m.label}
              type="button"
              onClick={() => onSlice(m.slice)}
              className="flex items-center gap-2.5 border-b border-[#EEF1EF] py-[11px] text-left"
            >
              <span className="h-[11px] w-[11px] shrink-0 rounded-[4px]" style={{ background: m.color }} />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-bold text-[#141A17]">{m.label}</span>
                <span className="mt-0.5 block text-[12px] text-[#7A8A82]">{m.sub}</span>
              </span>
              <span className="shrink-0 text-right">
                <span
                  className="block text-[16px] font-extrabold tracking-[-0.01em]"
                  style={{ color: m.label === "Still unpaid" ? "#B4601C" : "#141A17" }}
                >
                  {rupee(m.amount)}
                </span>
                <span className="mt-0.5 block text-[11px] font-bold text-[#9AA8A1]">{pct(m.amount)}</span>
              </span>
              <Chevron />
            </button>
          ))}
        </div>
      </RevCard>

      {/* Card 2 — subscriptions */}
      <RevCard eyebrow="SUBSCRIPTIONS" meta={`${rev.plans.length} ${rev.plans.length === 1 ? "plan" : "plans"}`}>
        <div className="mt-3.5 flex flex-col gap-2.5">
          {rev.plans.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => onSlice({ kind: "type", value: p.key, title: p.label })}
              className="rounded-[16px] border border-[#E7EBE9] px-4 py-3.5 text-left"
            >
              <div className="flex items-baseline gap-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-bold text-[#141A17]">{p.label}</div>
                  <div className="mt-0.5 text-[12px] text-[#7A8A82]">
                    {p.customers === 1 ? "1 customer" : `${p.customers} customers`} ·{" "}
                    {p.orders === 1 ? "1 order" : `${p.orders} orders`}
                  </div>
                </div>
                <div className="shrink-0 text-[17px] font-extrabold tracking-[-0.01em] text-[#141A17]">{rupee(p.total)}</div>
              </div>
              <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-[#EEF1EF]">
                <div
                  className="rounded-full transition-[width] duration-300"
                  style={{ width: `${p.total ? (p.paid / p.total) * 100 : 0}%`, background: "#DC2626" }}
                />
              </div>
              <div className="mt-2.5 flex justify-between gap-2.5">
                <span className="text-[13px] font-bold text-[#DC2626]">{rupee(p.paid)} paid</span>
                <span className="text-[13px] font-bold" style={{ color: p.due ? "#B4601C" : "#DC2626" }}>
                  {p.due ? `${rupee(p.due)} not paid` : "Fully settled"}
                </span>
              </div>
            </button>
          ))}
          {rev.plans.length === 0 && <div className="py-3 text-center text-[13px] text-[#7A8A82]">No orders in scope.</div>}
        </div>
      </RevCard>

      {/* Card 3 — sales by campaign */}
      <RevCard eyebrow="SALES BY CAMPAIGN" meta={`${campaigns.length} ${campaigns.length === 1 ? "campaign" : "campaigns"}`}>
        <CardSearch value={campQuery} onChange={onCampQuery} placeholder="Find a campaign" />
        <div className="mt-4 flex flex-col gap-3.5">
          {campaigns.map((c) => (
            <button key={c.name} type="button" onClick={() => onSlice({ kind: "campaign", value: c.name, title: c.name })} className="text-left">
              <div className="flex items-baseline gap-2.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-bold text-[#141A17]">{c.name}</div>
                  <div className="mt-0.5 text-[12px] text-[#7A8A82]">
                    {c.orders === 1 ? "1 order" : `${c.orders} orders`} ·{" "}
                    {c.customers === 1 ? "1 customer" : `${c.customers} customers`}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-[16px] font-extrabold tracking-[-0.01em] text-[#141A17]">{rupee(c.total)}</div>
                  <div className="mt-0.5 text-[11px] font-bold text-[#9AA8A1]">{pct(c.total)} of sales</div>
                </div>
              </div>
              {/* Both widths are a share of the PAGE total, so bar length compares
                  campaigns against each other rather than only internally. */}
              <div className="mt-2.5 flex h-2 overflow-hidden rounded-full bg-[#EEF1EF]">
                <div className="transition-[width] duration-300" style={{ width: width(c.total - c.due), background: "#DC2626" }} />
                <div className="transition-[width] duration-300" style={{ width: width(c.due), background: "#E8A56A" }} />
              </div>
              {c.due > 0 && <div className="mt-2 text-[12px] font-bold text-[#B4601C]">{rupee(c.due)} still unpaid</div>}
            </button>
          ))}
          {campaigns.length === 0 && (
            <div className="pb-0.5 pt-4 text-[13px] text-[#7A8A82]">No campaign matches “{campQuery}”.</div>
          )}
        </div>
      </RevCard>

      {/* Card 4 — top customers */}
      <RevCard
        eyebrow="TOP CUSTOMERS"
        meta={topQuery.trim() ? `${tops.length} ${tops.length === 1 ? "match" : "matches"}` : "by order value"}
      >
        <CardSearch value={topQuery} onChange={onTopQuery} placeholder="Find a customer" />
        <div className="mt-1.5 flex flex-col">
          {tops.map((c, i) => (
            <button key={c.id} type="button" onClick={() => onCustomer(c.id)} className="flex items-center gap-3 border-b border-[#EEF1EF] py-3 text-left">
              <span
                className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-[9px] text-[12px] font-extrabold"
                style={{ background: i === 0 ? "#DC2626" : "#FEF2F2", color: i === 0 ? "#fff" : "#DC2626" }}
              >
                {i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-bold text-[#141A17]">{c.name}</span>
                <span className="mt-0.5 block text-[12px] text-[#7A8A82]">
                  {c.orders === 1 ? "1 order" : `${c.orders} orders`} · {c.type === "Per order" ? "Pay per order" : c.type}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-[16px] font-extrabold tracking-[-0.01em] text-[#141A17]">{rupee(c.total)}</span>
                <span className="mt-0.5 block text-[11px] font-bold" style={{ color: c.due ? "#B4601C" : "#DC2626" }}>
                  {c.due ? `${rupee(c.due)} due` : "Settled"}
                </span>
              </span>
            </button>
          ))}
          {tops.length === 0 && (
            <div className="pb-0.5 pt-4 text-[13px] text-[#7A8A82]">No customer matches “{topQuery}”.</div>
          )}
        </div>
      </RevCard>
    </div>
  );
}

function RevCard({
  eyebrow, meta, metaGreen, children,
}: { eyebrow: string; meta: string; metaGreen?: boolean; children: React.ReactNode }) {
  return (
    <div className="rounded-[18px] bg-white p-[18px] shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
      <div className="flex items-baseline justify-between gap-2.5">
        <div className="text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">{eyebrow}</div>
        <div className={`shrink-0 text-[13px] ${metaGreen ? "font-bold text-[#DC2626]" : "text-[#7A8A82]"}`}>{meta}</div>
      </div>
      {children}
    </div>
  );
}

function CardSearch({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="mt-3.5 flex h-10 items-center gap-2 rounded-[12px] border border-[#E7EBE9] bg-[#F7F9F8] px-3">
      <Search className="h-[15px] w-[15px] shrink-0 text-[#9AA8A1]" strokeWidth={2.3} />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="min-w-0 flex-1 bg-transparent text-[14px] text-[#141A17] outline-none placeholder:text-[#9AA8A1]"
      />
    </div>
  );
}

/* ---------- drill-down list ---------- */

function SliceSheet({
  title, orders, paidOf, rangeLabel, onCustomer, onClose,
}: {
  title: string;
  orders: PaymentOrder[];
  paidOf: (o: PaymentOrder) => PayMode | null;
  rangeLabel: string;
  onCustomer: (id: string) => void;
  onClose: () => void;
}) {
  const total = orders.reduce((s, o) => s + o.amount, 0);
  const due = orders.filter((o) => !paidOf(o)).reduce((s, o) => s + o.amount, 0);
  const custs = new Set(orders.map((o) => o.customer_id)).size;
  return (
    <div>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[20px] font-extrabold leading-[1.25] tracking-[-0.02em] text-[#141A17]">{title}</div>
          <div className="mt-[5px] text-[13px] text-[#7A8A82]">
            {orders.length === 1 ? "1 order" : `${orders.length} orders`} ·{" "}
            {custs === 1 ? "1 customer" : `${custs} customers`} ·{" "}
            {rangeLabel}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-[22px] font-extrabold tracking-[-0.02em]" style={{ color: due ? "#B4601C" : "#141A17" }}>
            {rupee(total)}
          </div>
          <div className="mt-0.5 text-[11px] font-bold tracking-[0.08em] text-[#9AA8A1]">
            {due ? `OF WHICH ${rupee(due)} DUE` : "ALL SETTLED"}
          </div>
        </div>
      </div>

      <div className="mt-[18px] flex flex-col gap-2.5">
        {orders.map((o) => (
          <SliceRow key={o.id} order={o} paid={paidOf(o)} onCustomer={() => onCustomer(o.customer_id)} />
        ))}
      </div>

      {orders.length === 0 && (
        <div className="mt-4 rounded-[16px] bg-[#F7F9F8] px-[18px] py-[26px] text-center">
          <div className="text-[15px] font-bold text-[#141A17]">No orders here</div>
          <div className="mt-1.5 text-[13px] text-[#7A8A82]">Nothing matches this slice of the current filters.</div>
        </div>
      )}

      <button
        type="button"
        onClick={onClose}
        className="mt-[22px] flex h-[52px] w-full items-center justify-center rounded-[16px] bg-[#F4F6F4] text-[15px] font-bold text-[#141A17] hover:bg-[#EEF1EF]"
      >
        Close
      </button>
    </div>
  );
}

/**
 * One order in a drill-down list. Collapsed it shows only what you scan for —
 * who, whether they have paid, a way to call them, and how much. Everything
 * else (phone, order no, slot, campaign, plan, items, rider) is one tap away,
 * so a 69-order list stays readable.
 *
 * The phone link is a SIBLING of the toggle buttons, never nested inside one:
 * an <a> inside a <button> is invalid HTML and breaks hydration.
 */
function SliceRow({
  order,
  paid,
  onCustomer,
}: {
  order: PaymentOrder;
  paid: PayMode | null;
  onCustomer: () => void;
}) {
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen((v) => !v);
  return (
    <div className="overflow-hidden rounded-[16px] border border-[#E7EBE9] bg-white">
      <div className="flex items-center gap-2.5 px-4 py-3.5">
        <button type="button" onClick={toggle} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-bold text-[#141A17]">{order.customer_name}</span>
            <span
              className="mt-[3px] block text-[11px] font-extrabold tracking-[0.08em]"
              style={{ color: paid ? "#DC2626" : "#B4601C" }}
            >
              {paid ? `PAID · ${paid.toUpperCase()}` : "UNPAID"}
            </span>
          </span>
        </button>
        <a
          href={`tel:+91${order.customer_phone}`}
          aria-label={`Call ${order.customer_name}`}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#FEF2F2] hover:bg-[#E2EFE8]"
        >
          <Phone className="h-[15px] w-[15px] text-[#DC2626]" strokeWidth={2.3} />
        </a>
        <button type="button" onClick={toggle} className="flex shrink-0 items-center gap-1.5">
          <span className="text-[16px] font-extrabold tracking-[-0.01em] text-[#141A17]">{rupee(order.amount)}</span>
          <span
            className="grid h-[22px] w-[22px] place-items-center rounded-[7px] bg-[#F4F6F4] transition-transform duration-[220ms]"
            style={{ transform: open ? "rotate(180deg)" : "rotate(0deg)" }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#54655C" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 9.5 12 15.5 18 9.5" />
            </svg>
          </span>
        </button>
      </div>

      {open && (
        <div className="border-t border-[#EEF1EF] bg-[#FBFCFB] px-4 pb-3.5 pt-3">
          <DetailRow label="Phone" value={order.customer_phone} />
          <DetailRow label="Order" value={order.order_no ?? "—"} />
          <DetailRow label="Date" value={`${shortDate(order.meal_date)} · ${order.slot}`} />
          <DetailRow label="Campaign" value={order.campaign} />
          <DetailRow label="Customer type" value={order.customer_type} />
          {order.rider_name && <DetailRow label="Rider" value={order.rider_name} />}
          <div className="mt-2.5 text-[13px] leading-[1.45] text-[#54655C]">{order.items}</div>
          <div className="mt-3 flex items-center gap-2">
            <span
              className="rounded-full px-[11px] py-[5px] text-[12px] font-bold"
              style={{
                background: order.mode === "UPI" ? "#EAF1FB" : "#FBEEE4",
                color: order.mode === "UPI" ? "#28518F" : "#B4601C",
              }}
            >
              {paid ? `Paid by ${paid}` : order.mode === "UPI" ? "UPI expected" : "Cash expected"}
            </span>
            <button
              type="button"
              onClick={onCustomer}
              className="ml-auto text-[13px] font-bold text-[#DC2626] hover:underline"
            >
              Open customer →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-[5px]">
      <span className="shrink-0 text-[12px] text-[#9AA8A1]">{label}</span>
      <span className="min-w-0 truncate text-[13px] font-semibold text-[#141A17]">{value}</span>
    </div>
  );
}


/* ---------- date range ---------- */

/**
 * The page shows everything by default; this narrows it. Presets cover the
 * common cases and the two date inputs cover the rest. Navigating rather than
 * filtering in the client keeps the range in the URL, so a narrowed view can be
 * bookmarked and refreshed.
 */
function RangeSheet({
  from,
  to,
  today,
  rangeLabel,
}: {
  from: string;
  to: string;
  today: string;
  rangeLabel: string;
}) {
  const [f, setF] = useState(from === ALL_TIME_FROM ? "" : from);
  const [t, setT] = useState(to);
  const valid = f && t && f <= t;

  return (
    <div>
      <div className="flex items-center justify-between">
        <div className="text-[20px] font-extrabold tracking-[-0.02em] text-[#141A17]">Date range</div>
        <div className="text-[13px] font-bold text-[#DC2626]">{rangeLabel}</div>
      </div>
      <p className="mt-1.5 text-[14px] text-[#7A8A82]">
        Showing everything by default — an unpaid bill from last week is still owed today.
      </p>

      <div className="mt-5 text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">QUICK RANGES</div>
      <div className="mt-[11px] flex flex-wrap gap-2">
        {RANGE_PRESETS.map((r) => {
          const on = rangeLabel === r.label;
          return (
            <a
              key={r.label}
              href={r.href(today)}
              className="rounded-full border px-3.5 py-2.5 text-[14px] font-bold"
              style={{
                borderColor: on ? "#DC2626" : "#E3E8E5",
                background: on ? "#DC2626" : "#fff",
                color: on ? "#fff" : "#54655C",
              }}
            >
              {r.label}
            </a>
          );
        })}
      </div>

      <div className="mt-5 text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">CUSTOM</div>
      <div className="mt-[11px] flex items-center gap-2.5">
        <label className="flex-1">
          <span className="mb-1 block text-[12px] text-[#7A8A82]">From</span>
          <input
            type="date"
            value={f}
            max={today}
            onChange={(e) => setF(e.target.value)}
            className="h-[46px] w-full rounded-[14px] border border-[#E3E8E5] bg-white px-3 text-[15px] text-[#141A17] outline-none"
          />
        </label>
        <label className="flex-1">
          <span className="mb-1 block text-[12px] text-[#7A8A82]">To</span>
          <input
            type="date"
            value={t}
            max={today}
            onChange={(e) => setT(e.target.value)}
            className="h-[46px] w-full rounded-[14px] border border-[#E3E8E5] bg-white px-3 text-[15px] text-[#141A17] outline-none"
          />
        </label>
      </div>
      {f && t && f > t && (
        <p className="mt-2 text-[13px] font-semibold text-[#B4601C]">
          The start date is after the end date.
        </p>
      )}

      <a
        href={valid ? `/admin/payments?from=${f}&to=${t}` : "#"}
        aria-disabled={!valid}
        onClick={(e) => !valid && e.preventDefault()}
        className="mt-5 flex h-[54px] w-full items-center justify-center rounded-[16px] text-[16px] font-bold"
        style={{
          background: valid ? "#141A17" : "#EEF1EF",
          color: valid ? "#fff" : "#A3AFA9",
          cursor: valid ? "pointer" : "default",
        }}
      >
        Apply range
      </a>
      <a
        href={`/admin/payments?from=${ALL_TIME_FROM}`}
        className="mt-3 block w-full text-center text-[13px] font-bold text-[#DC2626]"
      >
        Show all time
      </a>
    </div>
  );
}
