import { redirect } from "next/navigation";
import { dailySalesSummary, listPayments, revenueByCampaign } from "@/lib/db/ops";
import {
  listPaymentsCampaignCards,
  listPaymentsDriverRows,
  listPaymentsPage,
  listPaymentsView,
} from "@/lib/db/paymentsView";
import { listRidersWithAvailability, todayInTz } from "@/lib/db/riders";
import { pageGuardGrant } from "../_guards";
import { PaymentsView } from "./PaymentsView";
import { RevenueAndSalesView } from "./RevenueAndSalesView";

export const dynamic = "force-dynamic";

/** Far enough back to cover every order the kitchen has ever taken. Reachable
 *  on purpose via ?from=2000-01-01, never as the default — see DEFAULT_DAYS. */
const ALL_TIME_FROM = "2000-01-01";

/**
 * How far back the page looks when the URL says nothing.
 *
 * This used to be ALL_TIME_FROM, which meant every visit paged the ENTIRE orders
 * table with customer/rider/item joins — measured at 7,991 rows and 14.5s. A
 * month covers the operational window (open dues, recent settlements); "All
 * time" is still one click away in the range picker.
 */
const DEFAULT_DAYS = 30;

/** Customers per page. The list is the unit users scan, not orders. */
const PAGE_SIZE = 50;

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export default async function PaymentsPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{
    from?: string; to?: string; tab?: string; range?: string;
    // Filters live in the URL so Postgres can apply them — see migration 0035.
    q?: string; mode?: string; campaign?: string; ctype?: string;
    status?: string; page?: string; source?: string; group?: string;
  }>;
}) {
  const searchParams = await searchParamsPromise;
  const session = await pageGuardGrant("billing");
  const today = todayInTz();

  // The revamp covers collections only. Revenue & Sales is a different report and
  // is kept reachable at ?tab=revenue rather than being dropped with the old page.
  // Revenue is full-admin-only: a sub-admin with `billing` works collections but
  // must never see turnover. Bounce them back to Collections.
  if (searchParams.tab === "revenue") {
    if (!session.isFullAdmin) redirect("/admin/payments");
    const range = (["day", "month", "all"] as const).find((r) => r === searchParams.range) ?? "week";
    const rFrom =
      range === "day" ? today
        : range === "month" ? `${today.slice(0, 7)}-01`
        : range === "all" ? ALL_TIME_FROM
        : addDays(today, -6);
    if (rFrom > today) redirect("/admin/payments?tab=revenue&range=week");
    const [summary, payments, campaignsRevenue] = await Promise.all([
      dailySalesSummary(rFrom, today),
      listPayments(500, { from: rFrom, to: today }),
      revenueByCampaign(rFrom, today),
    ]);
    return (
      <div className="mx-auto max-w-5xl space-y-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Revenue &amp; Sales</h1>
          <a href="/admin/payments" className="text-sm font-medium text-brand-green hover:underline">
            ← Back to Payments
          </a>
        </div>
        <RevenueAndSalesView
          range={range}
          from={rFrom}
          to={today}
          summary={summary}
          collected={payments.reduce((s, p) => s + Number(p.amount), 0)}
          campaigns={campaignsRevenue}
        />
      </div>
    );
  }

  // Default is the last 30 days. The page was once scoped to a single day, which
  // meant outstanding money aged out of view the moment the day rolled over — an
  // unpaid bill from last week is still owed today. A month keeps that in view
  // without reading the whole table; ?from= widens or narrows it on purpose,
  // from the control beside the filter icon.
  const iso = (v: string | undefined) => (/^\d{4}-\d{2}-\d{2}$/.test(v ?? "") ? (v as string) : null);
  const from = iso(searchParams.from) ?? addDays(today, -(DEFAULT_DAYS - 1));
  const to = iso(searchParams.to) ?? today;

  const range = { from, to: to > today ? today : to };

  // Filters are read here and applied in SQL. They used to live in component
  // state and run over the full downloaded list, which is why the page had to
  // fetch every order in the window to filter at all.
  const one = <T extends string>(v: string | undefined, allowed: readonly T[], dflt: T): T =>
    (allowed as readonly string[]).includes(v ?? "") ? (v as T) : dflt;
  const filters = {
    q: (searchParams.q ?? "").trim().slice(0, 60),
    mode: one(searchParams.mode, ["All", "UPI", "Cash"] as const, "All"),
    campaign: searchParams.campaign?.trim() || "All",
    ctype: one(searchParams.ctype, ["All", "Weekly", "Monthly", "Per order"] as const, "All"),
    tab: one(searchParams.status, ["all", "paid", "unpaid"] as const, "all"),
  };
  const source = one(searchParams.source, ["customers", "drivers"] as const, "customers");
  const groupBy = one(searchParams.group, ["customer", "campaign"] as const, "customer");
  const page = Math.max(1, Number(searchParams.page) || 1);

  // Each lens is fetched only when it is actually on screen, so nobody pays for
  // a view they are not looking at.
  const [pageData, riders, campaignCards, driverRows] = await Promise.all([
    listPaymentsPage(range, { ...filters, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    listRidersWithAvailability(today),
    groupBy === "campaign" ? listPaymentsCampaignCards(range, filters) : Promise.resolve(null),
    source === "drivers" ? listPaymentsDriverRows(range, filters) : Promise.resolve(null),
  ]);

  // 0035 not applied yet: fall back to the old whole-window fetch so the page
  // still renders (slowly) rather than showing nothing mid-deploy.
  const legacy = pageData ? null : await listPaymentsView(range);

  return (
    <PaymentsView
      page={pageData}
      legacy={legacy}
      campaignCards={campaignCards}
      driverRows={driverRows}
      filters={filters}
      source={source}
      groupBy={groupBy}
      pageNo={page}
      pageSize={PAGE_SIZE}
      today={today}
      from={from}
      to={to > today ? today : to}
      driverNames={riders.map((r) => ({ id: r.id, name: r.name, phone: r.phone }))}
      canSeeRevenue={session.isFullAdmin}
    />
  );
}
