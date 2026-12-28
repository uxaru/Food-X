import { NextResponse } from "next/server";
import { requireGrant } from "@/lib/session";
import {
  campaignPaymentBreakdown,
  customerOutstanding,
  dailySalesByDay,
  dailySalesSummary,
  listAdminOrders,
  listPayments,
  revenueByCampaign,
  riderCashHolding,
  riderPerformanceInRange,
  salesByGranularity,
  type Granularity,
} from "@/lib/db/ops";
import { todayInTz } from "@/lib/db/riders";
import { listPaymentsPage, type PaymentsFilters } from "@/lib/db/paymentsView";

type Report =
  | "summary"
  | "customers"
  | "payments"
  | "riders"
  | "campaigns"
  | "rider-performance"
  | "ledger";

/** Turnover reports — full admin only, matching the Revenue tab's own gate. */
const REVENUE_REPORTS: Report[] = ["summary", "campaigns"];

export async function GET(req: Request) {
  let session;
  try {
    session = await requireGrant("billing");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const url = new URL(req.url);
  const today = todayInTz();
  const from = url.searchParams.get("from") || today;
  const to = url.searchParams.get("to") || from;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return NextResponse.json({ error: "Invalid date range" }, { status: 400 });
  }
  const reportRaw = url.searchParams.get("report") ?? "summary";
  const report: Report =
    reportRaw === "customers" ||
    reportRaw === "payments" ||
    reportRaw === "riders" ||
    reportRaw === "campaigns" ||
    reportRaw === "rider-performance" ||
    reportRaw === "ledger"
      ? reportRaw
      : "summary";
  if (REVENUE_REPORTS.includes(report) && !session.isFullAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const granularity: Granularity =
    url.searchParams.get("granularity") === "week"
      ? "week"
      : url.searchParams.get("granularity") === "month"
        ? "month"
        : "day";

  const lines: string[] = [];
  const push = (...vals: (string | number | null | undefined)[]) =>
    lines.push(vals.map(toCell).join(","));

  let filename = "foodx-payments";

  if (report === "payments") {
    // The report behind the Payments screen: same SQL, same filters, so the file
    // matches what is on screen and is fast. (The older "customers" report scans
    // every order ever placed, which times out on a live database.)
    const sp = url.searchParams;
    const flag = (k: string) => sp.get(k) !== "0";
    const mode = sp.get("mode");
    const tab = sp.get("tab");
    const filters: PaymentsFilters = {
      q: sp.get("q") ?? "",
      mode: mode === "UPI" || mode === "Cash" ? mode : "All",
      campaign: sp.get("campaign") || "All",
      ctype: sp.get("ctype") || "All",
      tab: tab === "paid" || tab === "unpaid" ? tab : "all",
      limit: 5000,
      offset: 0,
    };
    const page = await listPaymentsPage({ from, to }, filters);
    if (!page) {
      return NextResponse.json({ error: "Payments report is unavailable" }, { status: 503 });
    }
    const withPhone = sp.get("contacts") === "1";
    const status = (o: { paid_method: string | null }) =>
      o.paid_method ? `Paid (${o.paid_method})` : "Unpaid";

    push("Food X payments report");
    push("Range", from, "to", to);
    push("");

    if (flag("summary")) {
      push("=== Summary ===");
      push("revenue", "collected", "pending", "customers");
      push(
        page.summary.revenue,
        page.summary.collected,
        Math.max(0, page.summary.revenue - page.summary.collected),
        page.summary.customerCount,
      );
      push("");
    }

    push("=== Customers ===");
    push(
      "customer_name",
      ...(withPhone ? ["customer_phone"] : []),
      "orders",
      "total",
      ...(flag("status") ? ["unpaid", "unpaid_orders"] : []),
    );
    for (const c of page.customers) {
      push(
        c.name,
        ...(withPhone ? [c.phone] : []),
        c.order_count,
        c.total,
        ...(flag("status") ? [c.unpaid, c.unpaid_count] : []),
      );
    }

    if (flag("orders")) {
      push("");
      push("=== Order lines ===");
      push(
        "date",
        "order_no",
        "customer_name",
        ...(withPhone ? ["customer_phone"] : []),
        "campaign",
        "items",
        "amount",
        ...(flag("status") ? ["status", "mode"] : []),
      );
      for (const o of page.orders) {
        push(
          o.meal_date,
          o.order_no ?? "",
          o.customer_name,
          ...(withPhone ? [o.customer_phone] : []),
          o.campaign,
          o.items,
          o.amount,
          ...(flag("status") ? [status(o), o.mode] : []),
        );
      }
    }
    filename = `foodx-payments-${from}_to_${to}`;
  } else if (report === "summary") {
    const periods = await salesByGranularity(from, to, granularity);
    push("Food X — Period summary");
    push("Range", from, "to", to, "Granularity", granularity);
    push("");
    push("period", "orders", "campaigns", "revenue", "collected", "outstanding");
    for (const p of periods) {
      push(p.label, p.orders, p.campaigns, p.revenue, p.collected, p.outstanding);
    }
    filename = `foodx-summary-${from}_to_${to}-${granularity}`;
  } else if (report === "customers") {
    const customers = await customerOutstanding();
    push("Food X — Pending by customer (all-time)");
    push("");
    push(
      "customer_name",
      "customer_phone",
      "cod_owed",
      "weekly_owed",
      "monthly_owed",
      "upi_awaiting",
      "total",
      "oldest_unpaid_date",
    );
    for (const c of customers) {
      push(
        c.customer_name ?? "",
        c.customer_phone,
        c.cod_owed,
        c.weekly_owed,
        c.monthly_owed,
        c.upi_awaiting,
        c.total,
        c.oldest_unpaid_date ?? "",
      );
    }
    filename = "foodx-pending-customers";
  } else if (report === "riders") {
    const riders = await riderCashHolding();
    push("Food X — Cash held by rider (all-time)");
    push("");
    push("rider_name", "phone", "cash_held", "stops", "unreconciled_payment_count");
    for (const r of riders) {
      push(r.rider_name, r.phone, r.cash_held, r.stops, r.unreconciled_payment_count);
    }
    filename = "foodx-rider-cash";
  } else if (report === "campaigns") {
    const rows = await revenueByCampaign(from, to);
    push("Food X — Revenue by campaign");
    push("Range", from, "to", to);
    push("");
    push(
      "campaign",
      "meal_type",
      "meal_date",
      "orders",
      "revenue",
      "collected",
      "outstanding",
    );
    for (const r of rows) {
      push(
        r.title,
        r.meal_type,
        r.meal_date,
        r.order_count,
        r.revenue,
        r.collected,
        r.outstanding,
      );
    }
    filename = `foodx-revenue-by-campaign-${from}_to_${to}`;
  } else if (report === "rider-performance") {
    const rows = await riderPerformanceInRange(from, to);
    push("Food X — Rider performance");
    push("Range", from, "to", to);
    push("");
    push("rider_name", "phone", "assigned", "delivered", "collected");
    for (const r of rows) {
      push(r.rider_name, r.phone, r.assigned, r.delivered, r.collected);
    }
    filename = `foodx-rider-performance-${from}_to_${to}`;
  } else {
    // ledger — full combined report (back-compat with the older single-CSV button).
    const [summary, byDay, pending, payments, byCampaign] = await Promise.all([
      dailySalesSummary(from, to),
      dailySalesByDay(from, to),
      listAdminOrders({
        payment_status: "pending",
        meal_date_from: from,
        meal_date_to: to,
      }),
      listPayments(2000, { from, to }),
      campaignPaymentBreakdown(from, to),
    ]);

    push("Food X payments report");
    push("Range", from, "to", to);
    push("");

    push("=== Summary ===");
    push("orders", "gross", "delivery", "net", "paid", "pending", "cod", "weekly");
    push(
      summary.orders,
      summary.gross,
      summary.delivery,
      summary.net,
      summary.paid,
      summary.pending,
      summary.cod,
      summary.weekly,
    );
    push("");

    push("=== Per-day breakdown ===");
    push("date", "orders", "gross", "delivery", "net", "paid", "pending", "cod", "weekly");
    for (const d of byDay) {
      push(
        d.meal_date,
        d.orders,
        d.gross,
        d.delivery,
        d.net,
        d.paid,
        d.pending,
        d.cod,
        d.weekly,
      );
    }
    push("");

    push("=== Awaiting UTR verification ===");
    push(
      "order_id",
      "customer_name",
      "customer_phone",
      "meal_date",
      "meal_type",
      "total",
      "utr",
      "created_at",
    );
    for (const o of pending) {
      push(
        o.id,
        o.customer.name ?? "",
        o.customer.phone,
        o.meal_date,
        o.meal_type,
        Number(o.total),
        o.upi_utr ?? "",
        o.created_at,
      );
    }
    push("");

    push("=== Per-campaign breakdown ===");
    push(
      "menu_id",
      "campaign",
      "meal_type",
      "meal_date",
      "upi_verified",
      "cod_collected",
      "weekly_received",
      "pending_upi",
      "outstanding_cod",
    );
    for (const c of byCampaign) {
      push(
        c.menu_id,
        c.title,
        c.meal_type,
        c.meal_date,
        c.upi_verified,
        c.cod_collected,
        c.weekly_received,
        c.pending_upi,
        c.outstanding_cod,
      );
    }
    push("");

    push("=== Recent payments ===");
    push(
      "recorded_at",
      "customer_name",
      "customer_phone",
      "method",
      "amount",
      "upi_utr",
      "recorded_by",
      "reconciled",
    );
    for (const p of payments) {
      push(
        p.recorded_at,
        p.customer.name ?? "",
        p.customer.phone,
        p.method,
        Number(p.amount),
        p.upi_utr ?? "",
        p.recorded_by,
        p.reconciled ? "yes" : "no",
      );
    }
    filename = `foodx-ledger-${from}_to_${to}`;
  }

  const csv = "\uFEFF" + lines.join("\n") + "\n";
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}

function toCell(v: string | number | null | undefined): string {
  if (v == null) return "";
  const s = String(v);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}
