"use client";

import { Download } from "lucide-react";
import { rupee } from "@/lib/format";
import type { RiderPerformanceRow } from "@/lib/db/ops";

export function RiderPerformanceTable({
  rows,
  from,
  to,
}: {
  rows: RiderPerformanceRow[];
  from: string;
  to: string;
}) {
  const totals = rows.reduce(
    (s, r) => ({
      delivered: s.delivered + r.delivered,
      collected: s.collected + r.collected,
      assigned: s.assigned + r.assigned,
    }),
    { delivered: 0, collected: 0, assigned: 0 },
  );
  const csvHref = `/api/admin/payments/export?report=rider-performance&from=${from}&to=${to}`;

  return (
    <section className="rounded-2xl border border-border bg-white">
      <header className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Rider performance
          </div>
          <div className="mt-0.5 text-sm text-muted-foreground">
            {rows.length} {rows.length === 1 ? "rider" : "riders"} · {totals.delivered}{" "}
            delivered ·{" "}
            <span className="font-semibold text-foreground">{rupee(totals.collected)}</span>{" "}
            collected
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
          No rider activity in this date range.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-5 py-3 font-semibold">Rider</th>
                <th className="px-3 py-3 text-right font-semibold">Assigned</th>
                <th className="px-3 py-3 text-right font-semibold">Delivered</th>
                <th className="px-5 py-3 text-right font-semibold">Cash collected</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={r.rider_id} className="hover:bg-muted/30">
                  <td className="px-5 py-3 align-top">
                    <div className="font-medium">{r.rider_name}</div>
                    <div className="text-xs text-muted-foreground">{r.phone}</div>
                  </td>
                  <td className="px-3 py-3 align-top text-right">{r.assigned}</td>
                  <td className="px-3 py-3 align-top text-right font-semibold text-emerald-700">
                    {r.delivered}
                  </td>
                  <td className="px-5 py-3 align-top text-right font-semibold">
                    {rupee(r.collected)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-border bg-muted/20 text-sm font-semibold">
              <tr>
                <td className="px-5 py-3">Total</td>
                <td className="px-3 py-3 text-right">{totals.assigned}</td>
                <td className="px-3 py-3 text-right text-emerald-700">{totals.delivered}</td>
                <td className="px-5 py-3 text-right">{rupee(totals.collected)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
