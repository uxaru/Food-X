"use client";

import { rupee } from "@/lib/format";
import type { CampaignRevenueRow, DailySales } from "@/lib/db/ops";
import { RangeFilter } from "../_nav/RangeFilter";
import { RevenueByCampaignTable } from "./RevenueByCampaignTable";

import type { Range } from "../_nav/RangeFilter";

export function RevenueAndSalesView({
  range,
  from,
  to,
  summary,
  collected,
  campaigns,
}: {
  range: Range;
  from: string;
  to: string;
  summary: DailySales;
  collected: number;
  campaigns: CampaignRevenueRow[];
}) {
  // Outstanding = the real per-order dues (COD + weekly + monthly + UPI
  // awaiting), summed from the campaign rows so the card matches the table.
  // The old `gross - collected` wrongly counted already-paid UPI orders as
  // owed (UPI payments aren't "banked" so collected stayed ₹0).
  const outstanding = campaigns.reduce((s, c) => s + c.outstanding, 0);
  // Money already in (paid via UPI + cash banked) = revenue minus what's owed.
  const received = Math.max(0, summary.gross - outstanding);

  return (
    <div className="space-y-5">
      <RangeFilter active={range} tab="revenue" />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Kpi label="Orders" value={String(summary.orders)} sub={dateBlurb(from, to)} />
        <Kpi
          label="Revenue"
          value={rupee(summary.gross)}
          sub={`Net ${rupee(summary.net)}`}
          tone="emerald"
        />
        <Kpi
          label="Received"
          value={rupee(received)}
          sub={`${rupee(collected)} banked`}
          tone="emerald"
        />
        <Kpi
          label="Outstanding"
          value={rupee(outstanding)}
          sub="awaiting collection"
          tone={outstanding > 0 ? "amber" : "emerald"}
        />
      </div>

      <RevenueByCampaignTable rows={campaigns} from={from} to={to} />
    </div>
  );
}

function dateBlurb(from: string, to: string): string {
  return from === to ? from : `${from} → ${to}`;
}

function Kpi({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "emerald" | "amber" | "muted";
}) {
  const valueTone =
    tone === "amber"
      ? "text-amber-700"
      : tone === "emerald"
        ? "text-emerald-700"
        : "text-foreground";
  return (
    <div className="rounded-xl border border-border bg-white p-4">
      <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
        {label}
      </div>
      <div className={`mt-1 text-2xl font-bold tabular-nums ${valueTone}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}
