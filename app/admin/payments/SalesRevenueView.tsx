"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { Download } from "lucide-react";
import { PendingAnnouncer, PendingOverlay } from "../_nav/PendingOverlay";
import { Input } from "@/components/ui/input";
import { rupee } from "@/lib/format";
import type {
  CampaignRevenueRow,
  CustomerOutstandingRow,
  DailySales,
  Granularity,
  PeriodRow,
  RiderCashRow,
  RiderPerformanceRow,
} from "@/lib/db/ops";
import { PendingCollectionsPanel } from "./PendingCollectionsPanel";
import { RevenueByCampaignTable } from "./RevenueByCampaignTable";
import { RiderPerformanceTable } from "./RiderPerformanceTable";

export function SalesRevenueView({
  from,
  to,
  granularity,
  summary,
  periods,
  campaignsCount,
  collected,
  customers,
  riders,
  campaignsRevenue,
  riderPerformance,
}: {
  from: string;
  to: string;
  granularity: Granularity;
  summary: DailySales;
  periods: PeriodRow[];
  campaignsCount: number;
  collected: number;
  customers: CustomerOutstandingRow[];
  riders: RiderCashRow[];
  campaignsRevenue: CampaignRevenueRow[];
  riderPerformance: RiderPerformanceRow[];
}) {
  const router = useRouter();
  const sp = useSearchParams();
  // Was `const [, startTransition]` — the pending flag was discarded, so range
  // and granularity changes (same-route, no loading.tsx) showed nothing at all.
  const [isPending, startTransition] = useTransition();
  const [downloadOpen, setDownloadOpen] = useState(false);

  function setRange(nextFrom: string, nextTo: string) {
    const next = new URLSearchParams(sp.toString());
    next.set("tab", "sales");
    next.set("from", nextFrom);
    next.set("to", nextTo);
    startTransition(() => router.replace(`/admin/payments?${next.toString()}`));
  }

  function setGranularity(g: Granularity) {
    const next = new URLSearchParams(sp.toString());
    next.set("tab", "sales");
    next.set("granularity", g);
    startTransition(() => router.replace(`/admin/payments?${next.toString()}`));
  }

  // Outstanding from the daily summary view = term dues + pending UPI for the
  // RANGE only. Pending-collections section pulls all-time customer dues; the
  // KPI tile uses the period-restricted figure (sums across periods).
  const outstandingForRange = periods.reduce((s, p) => s + p.outstanding, 0);

  const csvLinks: { label: string; href: string }[] = [
    {
      label: "Period summary",
      href: `/api/admin/payments/export?report=summary&from=${from}&to=${to}&granularity=${granularity}`,
    },
    {
      label: "Revenue by campaign",
      href: `/api/admin/payments/export?report=campaigns&from=${from}&to=${to}`,
    },
    {
      label: "Rider performance",
      href: `/api/admin/payments/export?report=rider-performance&from=${from}&to=${to}`,
    },
    {
      label: "Pending by customer",
      href: `/api/admin/payments/export?report=customers`,
    },
    {
      label: "Cash held by rider",
      href: `/api/admin/payments/export?report=riders`,
    },
    {
      label: "Full payments ledger",
      href: `/api/admin/payments/export?report=ledger&from=${from}&to=${to}`,
    },
  ];

  return (
    // `relative` so PendingOverlay veils this panel rather than the viewport.
    <div className="relative space-y-5">
      <PendingOverlay show={isPending} />
      <PendingAnnouncer show={isPending} />
      {/* Period + granularity bar */}
      <section className="rounded-2xl border border-border bg-white px-4 py-3">
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <label className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              From
            </div>
            <Input
              type="date"
              value={from}
              onChange={(e) => setRange(e.target.value, to)}
              className="h-10 w-44"
            />
          </label>
          <label className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              To
            </div>
            <Input
              type="date"
              value={to}
              onChange={(e) => setRange(from, e.target.value)}
              className="h-10 w-44"
            />
          </label>

          <div className="ml-auto flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Group by
              </div>
              <div className="inline-flex h-10 items-center rounded-md border border-border bg-white p-0.5 text-xs font-medium">
                {(["day", "week", "month"] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGranularity(g)}
                    className={[
                      "rounded px-3 py-1.5 transition",
                      granularity === g
                        ? "bg-foreground text-white"
                        : "text-muted-foreground hover:text-foreground",
                    ].join(" ")}
                  >
                    {g[0].toUpperCase() + g.slice(1)}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Export
              </div>
              <button
                type="button"
                onClick={() => setDownloadOpen((v) => !v)}
                className="inline-flex h-10 items-center gap-2 rounded-md border border-border bg-white px-3 text-xs font-semibold hover:bg-muted"
              >
                <Download className="h-3.5 w-3.5" /> Download CSV
              </button>
              {downloadOpen && (
                <div
                  onMouseLeave={() => setDownloadOpen(false)}
                  className="absolute right-0 top-full z-30 mt-1 w-56 overflow-hidden rounded-lg border border-border bg-white shadow-lg"
                >
                  {csvLinks.map((l) => (
                    <a
                      key={l.label}
                      href={l.href}
                      onClick={() => setDownloadOpen(false)}
                      className="flex items-center justify-between px-3 py-2 text-xs hover:bg-muted"
                    >
                      <span>{l.label}</span>
                      <Download className="h-3 w-3 text-muted-foreground" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* KPI tiles */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Stat label="Orders" value={String(summary.orders)} />
        <Stat label="Campaigns" value={String(campaignsCount)} />
        <Stat
          label="Revenue"
          value={rupee(summary.gross)}
          sub={`Net ${rupee(summary.net)}`}
        />
        <Stat
          label="Collected"
          value={rupee(collected)}
          sub="payments in range"
          tone="ok"
        />
        <Stat
          label="Outstanding"
          value={rupee(outstandingForRange)}
          sub="excludes settled"
          tone={outstandingForRange > 0 ? "warn" : "ok"}
        />
      </section>

      {/* Per-period breakdown table */}
      <section className="overflow-x-auto rounded-2xl border border-border bg-white">
        <table className="w-full text-sm tabular-nums">
          <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">{labelForGranularity(granularity)}</th>
              <th className="px-4 py-3 text-right font-semibold">Orders</th>
              <th className="px-4 py-3 text-right font-semibold">Campaigns</th>
              <th className="px-4 py-3 text-right font-semibold">Revenue</th>
              <th className="px-4 py-3 text-right font-semibold">Collected</th>
              <th className="px-4 py-3 text-right font-semibold">Outstanding</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {periods.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                  No data in the selected range.
                </td>
              </tr>
            )}
            {periods.map((p) => (
              <tr
                key={p.key}
                className="cursor-pointer transition hover:bg-muted/30"
                onClick={() => setRange(p.from, p.to)}
                title="Drill into this period"
              >
                <td className="px-4 py-3 font-medium">{p.label}</td>
                <td className="px-4 py-3 text-right">{p.orders}</td>
                <td className="px-4 py-3 text-right">{p.campaigns}</td>
                <td className="px-4 py-3 text-right font-semibold">{rupee(p.revenue)}</td>
                <td className="px-4 py-3 text-right text-emerald-700">
                  {rupee(p.collected)}
                </td>
                <td
                  className={`px-4 py-3 text-right ${
                    p.outstanding > 0 ? "text-amber-700" : "text-muted-foreground"
                  }`}
                >
                  {rupee(p.outstanding)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <PendingCollectionsPanel customers={customers} riders={riders} />

      <RevenueByCampaignTable rows={campaignsRevenue} from={from} to={to} />

      <RiderPerformanceTable rows={riderPerformance} from={from} to={to} />
    </div>
  );
}

function labelForGranularity(g: Granularity): string {
  if (g === "week") return "Week";
  if (g === "month") return "Month";
  return "Date";
}

function Stat({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "ok" | "warn";
}) {
  const valueCls =
    tone === "warn"
      ? "text-amber-700"
      : tone === "ok"
        ? "text-emerald-700"
        : "text-foreground";
  return (
    <div className="rounded-2xl border border-border bg-white p-4">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        {label}
      </div>
      <div className={`mt-0.5 text-2xl font-bold tabular-nums ${valueCls}`}>{value}</div>
      {sub && <div className="text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  );
}
