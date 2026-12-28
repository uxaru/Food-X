"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { rupee, formatMealLabel, formatTime12 } from "@/lib/format";
import type { CampaignSummary } from "@/lib/db/campaigns";
import { LinkArrow, LinkBusy } from "../_nav/LinkSpinner";
import { EmptyState, LightTable, SegmentedTabs, Td, Th } from "./_shared";

type Tab = "live" | "pending" | "history";

function shortDateLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("en-US", { month: "short", day: "2-digit", timeZone: "UTC" });
}

function totalPending(c: CampaignSummary): number {
  return (
    c.cod_outstanding +
    c.weekly_outstanding +
    c.monthly_outstanding +
    c.pending_upi_amount +
    c.cash_with_rider
  );
}

export function OrdersRoster({
  live,
  pending,
  settled,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  isFullAdmin: _isFullAdmin = true,
}: {
  live: CampaignSummary[];
  pending: CampaignSummary[];
  settled: CampaignSummary[];
  /** Reserved for hiding mutation controls in future revisions. */
  isFullAdmin?: boolean;
}) {
  const [tab, setTab] = useState<Tab>("live");
  const tabs: { key: Tab; label: string; count: number }[] = [
    { key: "live", label: "Live", count: live.length },
    { key: "pending", label: "Pending payment", count: pending.length },
    { key: "history", label: "History", count: settled.length },
  ];

  return (
    <div className="space-y-5">
      <SegmentedTabs tabs={tabs} active={tab} onChange={setTab} />

      {tab === "live" && (
        <Section title="Live now">
          {live.length === 0 ? (
            <EmptyState text="No campaigns are live right now." />
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden md:block">
                <LightTable minWidth={840}>
                  <thead className="bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <Th>Campaign</Th>
                      <Th>Meal · date</Th>
                      <Th>Cutoff</Th>
                      <Th align="right">Orders</Th>
                      <Th align="right">Kitchen</Th>
                      <Th align="right">Out</Th>
                      <Th align="right">Delivered</Th>
                      <Th align="right">Gross</Th>
                      <Th align="right" className="pr-5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {live.map((c) => (
                      <LiveRow key={c.menu_id} c={c} />
                    ))}
                  </tbody>
                </LightTable>
              </div>
              {/* Mobile card list */}
              <ul className="space-y-2 md:hidden">
                {live.map((c) => (
                  <LiveCard key={c.menu_id} c={c} />
                ))}
              </ul>
            </>
          )}
        </Section>
      )}

      {tab === "pending" && (
        <Section title="Pending payment">
          {pending.length === 0 ? (
            <EmptyState text="Everything that's delivered is paid in. Nothing pending." />
          ) : (
            <>
              <div className="hidden md:block">
                <LightTable minWidth={640}>
                  <thead className="bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <Th>Campaign</Th>
                      <Th>Meal · date</Th>
                      <Th align="right">Orders</Th>
                      <Th align="right">Gross</Th>
                      <Th align="right">Pending</Th>
                      <Th align="right" className="pr-5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {pending.map((c) => (
                      <PendingRow key={c.menu_id} c={c} />
                    ))}
                  </tbody>
                </LightTable>
              </div>
              <ul className="space-y-2 md:hidden">
                {pending.map((c) => (
                  <PendingCard key={c.menu_id} c={c} />
                ))}
              </ul>
            </>
          )}
        </Section>
      )}

      {tab === "history" && (
        <Section title="History · settled">
          {settled.length === 0 ? (
            <EmptyState text="No settled campaigns in the last 60 days." />
          ) : (
            <>
              <div className="hidden md:block">
                <LightTable minWidth={640}>
                  <thead className="bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <Th>Campaign</Th>
                      <Th>Meal · date</Th>
                      <Th align="right">Orders</Th>
                      <Th align="right">Gross</Th>
                      <Th align="right" className="pr-5">
                        Status
                      </Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {settled.map((c) => (
                      <HistoryRow key={c.menu_id} c={c} />
                    ))}
                  </tbody>
                </LightTable>
              </div>
              <ul className="space-y-2 md:hidden">
                {settled.map((c) => (
                  <HistoryCard key={c.menu_id} c={c} />
                ))}
              </ul>
            </>
          )}
        </Section>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold uppercase tracking-[0.18em] text-muted-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}

function LiveRow({ c }: { c: CampaignSummary }) {
  const drillHref = `/admin/orders?menu=${c.menu_id}`;
  return (
    <tr className="hover:bg-muted/30">
      <Td className="font-semibold text-foreground">{c.title}</Td>
      <Td className="text-muted-foreground">
        {formatMealLabel(c.meal_type)} · {shortDateLabel(c.meal_date)}
      </Td>
      <Td className="text-muted-foreground">{formatTime12(c.cutoff_time)}</Td>
      <Td align="right">{c.order_count}</Td>
      <Td align="right">
        {c.queued_count > 0 ? c.queued_count : <span className="text-muted-foreground">—</span>}
      </Td>
      <Td align="right">
        {c.out_count > 0 ? c.out_count : <span className="text-muted-foreground">—</span>}
      </Td>
      <Td align="right">
        {c.delivered_count > 0 ? (
          c.delivered_count
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </Td>
      <Td align="right" className="font-semibold">
        {rupee(c.gross)}
      </Td>
      <Td align="right" className="pr-5">
        <Link
          href={drillHref}
          className="inline-flex items-center gap-1 text-xs font-semibold text-brand-gold hover:underline"
          aria-label={`Manage ${c.title}`}
        >
          Manage
          {/* Drill-down is a same-route ?menu= change, so loading.tsx never
           *  fires — this is the only feedback the click gets. */}
          <LinkArrow>
            <ArrowRight className="h-3 w-3" />
          </LinkArrow>
        </Link>
      </Td>
    </tr>
  );
}

function PendingRow({ c }: { c: CampaignSummary }) {
  const drillHref = `/admin/orders?menu=${c.menu_id}`;
  const pending = totalPending(c);
  return (
    <tr className="hover:bg-muted/30">
      <Td className="font-semibold text-foreground">{c.title}</Td>
      <Td className="text-muted-foreground">
        {formatMealLabel(c.meal_type)} · {shortDateLabel(c.meal_date)}
      </Td>
      <Td align="right">{c.order_count}</Td>
      <Td align="right">{rupee(c.gross)}</Td>
      <Td align="right" className="font-semibold text-amber-700">
        {rupee(pending)}
      </Td>
      <Td align="right" className="pr-5">
        <Link
          href={drillHref}
          className="inline-flex items-center gap-1 text-xs font-semibold text-brand-gold hover:underline"
        >
          View
          <LinkArrow>
            <ArrowRight className="h-3 w-3" />
          </LinkArrow>
        </Link>
      </Td>
    </tr>
  );
}

// ── Mobile cards ────────────────────────────────────────────────────────────

function LiveCard({ c }: { c: CampaignSummary }) {
  const drillHref = `/admin/orders?menu=${c.menu_id}`;
  return (
    <li className="rounded-xl border border-border bg-white p-3">
      <Link href={drillHref} className="block" aria-label={`Manage ${c.title}`}>
        <LinkBusy>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{c.title}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {formatMealLabel(c.meal_type)} · {shortDateLabel(c.meal_date)} · cutoff{" "}
              {formatTime12(c.cutoff_time)}
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="text-sm font-bold tabular-nums">{rupee(c.gross)}</div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
              gross
            </div>
          </div>
        </div>
        <div className="mt-2 grid grid-cols-4 gap-2 text-xs tabular-nums">
          <CountBox label="Orders" value={c.order_count} />
          <CountBox label="Kitchen" value={c.queued_count} />
          <CountBox label="Out" value={c.out_count} />
          <CountBox label="Delivered" value={c.delivered_count} />
        </div>
        </LinkBusy>
      </Link>
    </li>
  );
}

function CountBox({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md bg-muted/40 px-2 py-1.5 text-center">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div
        className={
          value > 0 ? "text-sm font-semibold" : "text-sm text-muted-foreground"
        }
      >
        {value > 0 ? value : "—"}
      </div>
    </div>
  );
}

function PendingCard({ c }: { c: CampaignSummary }) {
  const drillHref = `/admin/orders?menu=${c.menu_id}`;
  const pending = totalPending(c);
  return (
    <li className="rounded-xl border border-border bg-white p-3">
      <Link href={drillHref} className="block">
        <LinkBusy>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{c.title}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {formatMealLabel(c.meal_type)} · {shortDateLabel(c.meal_date)} · {c.order_count}{" "}
              {c.order_count === 1 ? "order" : "orders"}
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="text-sm font-bold tabular-nums text-amber-700">
              {rupee(pending)}
            </div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
              pending
            </div>
          </div>
        </div>
        <div className="mt-2 text-xs text-muted-foreground">
          Gross <span className="font-semibold text-foreground">{rupee(c.gross)}</span>
        </div>
        </LinkBusy>
      </Link>
    </li>
  );
}

function HistoryCard({ c }: { c: CampaignSummary }) {
  const drillHref = `/admin/orders?menu=${c.menu_id}`;
  const isEmpty = c.order_count === 0;
  return (
    <li className="rounded-xl border border-border bg-white p-3">
      <Link href={drillHref} className="block">
        <LinkBusy>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{c.title}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {formatMealLabel(c.meal_type)} · {shortDateLabel(c.meal_date)} · {c.order_count}{" "}
              {c.order_count === 1 ? "order" : "orders"}
            </div>
          </div>
          <div className="shrink-0 text-right">
            {isEmpty ? (
              <span className="text-xs text-muted-foreground">No orders</span>
            ) : (
              <>
                <div className="text-sm font-bold tabular-nums">{rupee(c.gross)}</div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700">
                  Cleared
                </div>
              </>
            )}
          </div>
        </div>
        </LinkBusy>
      </Link>
    </li>
  );
}

function HistoryRow({ c }: { c: CampaignSummary }) {
  const drillHref = `/admin/orders?menu=${c.menu_id}`;
  const isEmpty = c.order_count === 0;
  return (
    <tr className="hover:bg-muted/30">
      <Td className="font-semibold text-foreground">{c.title}</Td>
      <Td className="text-muted-foreground">
        {formatMealLabel(c.meal_type)} · {shortDateLabel(c.meal_date)}
      </Td>
      <Td align="right">{c.order_count}</Td>
      <Td align="right">
        {isEmpty ? <span className="text-muted-foreground">—</span> : rupee(c.gross)}
      </Td>
      <Td align="right" className="pr-5">
        {isEmpty ? (
          <span className="text-xs text-muted-foreground">Closed · no orders</span>
        ) : (
          <Link
            href={drillHref}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:underline"
          >
            <LinkArrow>
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            </LinkArrow>
            Cleared
          </Link>
        )}
      </Td>
    </tr>
  );
}

