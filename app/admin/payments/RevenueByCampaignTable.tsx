"use client";

import { Download } from "lucide-react";
import { rupee, formatMealLabel } from "@/lib/format";
import type { CampaignRevenueRow } from "@/lib/db/ops";

function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("en-US", { month: "short", day: "2-digit", timeZone: "UTC" });
}

export function RevenueByCampaignTable({
  rows,
  from,
  to,
}: {
  rows: CampaignRevenueRow[];
  from: string;
  to: string;
}) {
  const totals = rows.reduce(
    (s, r) => ({
      orders: s.orders + r.order_count,
      revenue: s.revenue + r.revenue,
      collected: s.collected + r.collected,
      outstanding: s.outstanding + r.outstanding,
    }),
    { orders: 0, revenue: 0, collected: 0, outstanding: 0 },
  );
  const csvHref = `/api/admin/payments/export?report=campaigns&from=${from}&to=${to}`;

  return (
    <section className="rounded-2xl border border-border bg-white">
      <header className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Revenue by campaign
          </div>
          <div className="mt-0.5 text-sm text-muted-foreground">
            {rows.length} {rows.length === 1 ? "campaign" : "campaigns"} · {totals.orders}{" "}
            orders · <span className="font-semibold text-foreground">{rupee(totals.revenue)}</span>
          </div>
        </div>
        <a
          href={csvHref}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-white px-3 text-xs font-semibold hover:bg-muted"
        >
          <Download className="h-3.5 w-3.5" /> CSV
        </a>
      </header>
      {rows.length === 0 ? (
        <div className="px-5 py-10 text-center text-sm text-muted-foreground">
          No campaigns in this date range.
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm tabular-nums">
              <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-semibold">Campaign</th>
                  <th className="px-3 py-3 font-semibold">Meal · date</th>
                  <th className="px-3 py-3 text-right font-semibold">Orders</th>
                  <th className="px-3 py-3 text-right font-semibold">Revenue</th>
                  <th className="px-3 py-3 text-right font-semibold">Collected</th>
                  <th className="px-5 py-3 text-right font-semibold">Outstanding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r) => (
                  <tr key={r.menu_id} className="hover:bg-muted/30">
                    <td className="px-5 py-3 align-top font-medium">{r.title}</td>
                    <td className="px-3 py-3 align-top text-muted-foreground">
                      {formatMealLabel(r.meal_type)} · {shortDate(r.meal_date)}
                    </td>
                    <td className="px-3 py-3 align-top text-right">{r.order_count}</td>
                    <td className="px-3 py-3 align-top text-right font-semibold">
                      {rupee(r.revenue)}
                    </td>
                    <td className="px-3 py-3 align-top text-right text-emerald-700">
                      {rupee(r.collected)}
                    </td>
                    <td
                      className={`px-5 py-3 align-top text-right ${
                        r.outstanding > 0 ? "text-amber-700" : "text-muted-foreground"
                      }`}
                    >
                      {rupee(r.outstanding)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-border bg-muted/20 text-sm font-semibold">
                <tr>
                  <td className="px-5 py-3" colSpan={2}>
                    Total
                  </td>
                  <td className="px-3 py-3 text-right">{totals.orders}</td>
                  <td className="px-3 py-3 text-right">{rupee(totals.revenue)}</td>
                  <td className="px-3 py-3 text-right text-emerald-700">
                    {rupee(totals.collected)}
                  </td>
                  <td className="px-5 py-3 text-right text-amber-700">
                    {rupee(totals.outstanding)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Mobile card list */}
          <ul className="divide-y divide-border md:hidden">
            {rows.map((r) => (
              <li key={r.menu_id} className="px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold">{r.title}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {formatMealLabel(r.meal_type)} · {shortDate(r.meal_date)} · {r.order_count}{" "}
                      {r.order_count === 1 ? "order" : "orders"}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-sm font-bold tabular-nums">{rupee(r.revenue)}</div>
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      revenue
                    </div>
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 text-xs tabular-nums">
                  <div className="rounded-md bg-emerald-50 px-2 py-1 text-emerald-700">
                    <div className="text-[10px] uppercase tracking-wider">Collected</div>
                    <div className="font-semibold">{rupee(r.collected)}</div>
                  </div>
                  <div
                    className={[
                      "rounded-md px-2 py-1",
                      r.outstanding > 0
                        ? "bg-amber-50 text-amber-700"
                        : "bg-muted text-muted-foreground",
                    ].join(" ")}
                  >
                    <div className="text-[10px] uppercase tracking-wider">Outstanding</div>
                    <div className="font-semibold">{rupee(r.outstanding)}</div>
                  </div>
                </div>
              </li>
            ))}
            <li className="bg-muted/20 px-4 py-3 text-sm font-semibold tabular-nums">
              <div className="flex items-center justify-between">
                <span>Total · {totals.orders} orders</span>
                <span>{rupee(totals.revenue)}</span>
              </div>
              <div className="mt-1 flex items-center justify-between text-xs">
                <span className="text-emerald-700">
                  Collected {rupee(totals.collected)}
                </span>
                <span className="text-amber-700">
                  Outstanding {rupee(totals.outstanding)}
                </span>
              </div>
            </li>
          </ul>
        </>
      )}
    </section>
  );
}
