"use client";

import Link from "next/link";
import { useState } from "react";
import { formatMealLabel, rupee } from "@/lib/format";
import type { OrderSummary } from "@/lib/db/orders";

type Tab = "upcoming" | "past";

function paymentLabel(o: OrderSummary): string {
  // 'received' and 'handover' are settlement stages on OUR side — the customer
  // has already handed the money over in both, so showing them "Payment pending"
  // reads as though their payment never landed.
  if (
    o.payment_status === "paid" ||
    o.payment_status === "received" ||
    o.payment_status === "handover"
  )
    return "Paid";
  if (o.payment_status === "cod") return "Pay on delivery";
  if (o.payment_status === "weekly") return "Weekly billing";
  if (o.payment_status === "monthly") return "Monthly billing";
  return o.upi_utr ? "Awaiting verification" : "Payment pending";
}

export function OrdersTabs({
  upcoming,
  past,
}: {
  upcoming: OrderSummary[];
  past: OrderSummary[];
}) {
  // Default to whichever bucket has rows; prefer Recent when both do.
  const [tab, setTab] = useState<Tab>(upcoming.length > 0 ? "upcoming" : "past");
  const tabs: { key: Tab; label: string; count: number }[] = [
    { key: "upcoming", label: "Recent Order", count: upcoming.length },
    { key: "past", label: "Past Order", count: past.length },
  ];
  const list = tab === "upcoming" ? upcoming : past;
  const emptyText =
    tab === "upcoming"
      ? "Nothing in flight right now — every order is delivered."
      : "No completed orders yet.";

  return (
    <div className="space-y-5">
      <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-zinc-100 p-1">
        {tabs.map((t) => {
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={[
                "inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition",
                active
                  ? "bg-foreground text-white shadow-sm"
                  : "text-foreground hover:bg-white",
              ].join(" ")}
            >
              <span>{t.label}</span>
              <span
                className={[
                  "rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none",
                  active ? "bg-white/20 text-white" : "bg-foreground text-white",
                ].join(" ")}
              >
                {t.count}
              </span>
            </button>
          );
        })}
      </div>

      {list.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-muted/40 p-8 text-center text-sm text-muted-foreground">
          {emptyText}
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 sm:gap-4">
          {list.map((o) => (
            <li key={o.id}>
              <Link
                href={`/order/${o.id}`}
                className="flex items-center justify-between rounded-2xl border border-border bg-white p-4 transition hover:border-brand-gold/60 hover:shadow-md"
              >
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-brand-gold">
                    {formatMealLabel(o.meal_type as "lunch" | "dinner" | "festival")} ·{" "}
                    {o.meal_date}
                  </div>
                  <div className="mt-1 text-base font-bold">
                    {o.items.length} item{o.items.length === 1 ? "" : "s"} ·{" "}
                    {rupee(Number(o.total))}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">{paymentLabel(o)}</div>
                </div>
                <span className="ml-3 shrink-0 text-2xl font-bold text-brand-gold">→</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
