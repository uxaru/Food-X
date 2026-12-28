"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight, Phone, Printer, X } from "lucide-react";
import { formatMealLabel, formatTime12 } from "@/lib/format";
import type { MealType } from "@/lib/db/types";
import type { KitchenRow } from "@/lib/db/ops";

const NAVY = "#0F1929";

type SortBy = "name" | "count";
const SORT_KEY = "kitchen-sort";
const byName = (a: KitchenRow, b: KitchenRow) =>
  a.label.localeCompare(b.label, "en", { sensitivity: "base", numeric: true });

function sortRows(rows: KitchenRow[], by: SortBy): KitchenRow[] {
  return [...rows].sort(by === "count" ? (a, b) => b.quantity - a.quantity || byName(a, b) : byName);
}

function shortDateLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("en-US", { month: "short", day: "2-digit", timeZone: "UTC" });
}

export function KitchenCampaignCard({
  date,
  menuId,
  title,
  mealType,
  cutoffTime,
  rows,
  canPrint = true,
}: {
  date: string;
  menuId: string;
  title: string;
  mealType: MealType;
  cutoffTime: string;
  rows: KitchenRow[];
  /** Hide the Print bills link when the viewer lacks the billing grant. */
  canPrint?: boolean;
}) {
  const cutoffShort = formatTime12(cutoffTime);
  const dateLabel = shortDateLabel(date);
  // Which item's per-customer packing breakdown is open in the bottom sheet.
  const [openLabel, setOpenLabel] = useState<string | null>(null);
  const activeRow = openLabel ? rows.find((r) => r.label === openLabel) ?? null : null;
  // Dish name A–Z by default; the kitchen can switch to biggest count first.
  // Remembered on this device so every campaign card opens the same way.
  const [sortBy, setSortBy] = useState<SortBy>("name");
  useEffect(() => {
    try {
      if (localStorage.getItem(SORT_KEY) === "count") setSortBy("count");
    } catch {}
  }, []);
  function chooseSort(by: SortBy) {
    setSortBy(by);
    try {
      localStorage.setItem(SORT_KEY, by);
    } catch {}
  }
  const sorted = sortRows(rows, sortBy);

  return (
    <article
      className="rounded-3xl p-5 text-white shadow-xl shadow-accent-ink/20 md:p-7"
      style={{ backgroundColor: NAVY }}
    >
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-xl font-bold leading-tight tracking-tight md:text-2xl">
            {formatMealLabel(mealType)} — {dateLabel}
          </h3>
          <div className="mt-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/50">
            Cutoff {cutoffShort}
          </div>
          {title && (
            <div className="mt-1 truncate text-sm text-white/60" title={title}>
              {title}
            </div>
          )}
        </div>
        {canPrint && (
          <Link
            href={`/admin/orders/print?date=${date}&menu=${menuId}`}
            target="_blank"
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/20 bg-white/5 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/10"
            aria-label="Print all bills for this campaign"
          >
            <Printer className="h-3.5 w-3.5" />
            Print bills
          </Link>
        )}
      </header>

      {rows.length > 0 ? (
        <>
          <div className="mt-3 flex items-center justify-between gap-3">
            <div className="text-[10px] font-medium uppercase tracking-[0.15em] text-white/40">
              Tap an item for the per-customer packing list
            </div>
            <div
              role="group"
              aria-label="Sort dishes"
              className="flex shrink-0 rounded-full border border-white/15 bg-white/5 p-0.5 text-xs font-semibold"
            >
              {(
                [
                  ["name", "Dish name"],
                  ["count", "Dish count"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => chooseSort(key)}
                  aria-pressed={sortBy === key}
                  className={`rounded-full px-3 py-1 transition ${
                    sortBy === key ? "bg-white text-[#0F1929]" : "text-white/70 hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-2 divide-y divide-white/10 border-t border-white/10">
            {sorted.map((r) => (
              <button
                key={r.label}
                type="button"
                onClick={() => setOpenLabel(r.label)}
                disabled={r.customers.length === 0}
                className="flex w-full items-center justify-between gap-2 px-2 py-4 text-left transition hover:bg-white/5 disabled:cursor-default disabled:hover:bg-transparent"
              >
                <span className="flex min-w-0 items-center gap-2 text-base font-medium">
                  {r.icon && (
                    <span aria-hidden className="text-xl leading-none">
                      {r.icon}
                    </span>
                  )}
                  <span className="truncate">{r.label}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  <span className="text-lg font-bold tracking-tight tabular-nums">
                    ×{r.quantity}
                  </span>
                  {r.customers.length > 0 && (
                    <ChevronRight className="h-4 w-4 text-white/40" />
                  )}
                </span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="mt-4 rounded-2xl border border-dashed border-white/15 px-4 py-6 text-center text-sm text-white/60">
          No orders yet — nothing to prep.
        </div>
      )}

      {activeRow && (
        <PackingSheet row={activeRow} onClose={() => setOpenLabel(null)} />
      )}
    </article>
  );
}

/* ---------- Per-customer packing breakdown (slide-up sheet) ---------- */

function PackingSheet({ row, onClose }: { row: KitchenRow; onClose: () => void }) {
  // Lock body scroll + close on Escape while the sheet is open.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const customerCount = row.customers.length;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end text-foreground">
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 bg-black/50 backdrop-blur-sm animate-[fadeIn_0.18s_ease-out]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Packing list for ${row.label}`}
        className="relative mx-auto flex max-h-[85vh] w-full max-w-lg flex-col rounded-t-3xl bg-white shadow-2xl shadow-black/30 ring-1 ring-black/5 animate-[sheetUp_0.24s_ease-out]"
      >
        <style jsx global>{`
          @keyframes fadeIn {
            from {
              opacity: 0;
            }
            to {
              opacity: 1;
            }
          }
          @keyframes sheetUp {
            from {
              transform: translateY(100%);
            }
            to {
              transform: translateY(0);
            }
          }
        `}</style>

        {/* Grab handle */}
        <div className="flex justify-center pt-3">
          <span className="h-1.5 w-10 rounded-full bg-foreground/15" />
        </div>

        <header className="flex items-start justify-between gap-3 px-5 pb-3 pt-2">
          <div className="min-w-0">
            <h4 className="flex items-center gap-2 text-lg font-bold tracking-tight">
              {row.icon && (
                <span aria-hidden className="text-xl leading-none">
                  {row.icon}
                </span>
              )}
              <span className="truncate">{row.label}</span>
            </h4>
            <p className="mt-0.5 text-xs text-muted-foreground">
              <span className="font-semibold text-foreground tabular-nums">×{row.quantity}</span>{" "}
              total · {customerCount} customer{customerCount === 1 ? "" : "s"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <ul className="flex-1 divide-y divide-border overflow-y-auto px-2 pb-[max(env(safe-area-inset-bottom),1rem)]">
          {row.customers.map((c) => (
            <li
              key={c.phone}
              className="flex items-center justify-between gap-3 px-3 py-3"
            >
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">
                  {c.name ?? "—"}
                  {c.orderNo && (
                    <span className="ml-2 font-mono text-[10px] font-medium text-brand-green">
                      {c.orderNo}
                    </span>
                  )}
                </div>
                <a
                  href={`tel:${c.phone}`}
                  className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                >
                  <Phone className="h-3 w-3" />
                  {c.phone}
                </a>
              </div>
              <span className="shrink-0 rounded-lg bg-foreground px-2.5 py-1 text-sm font-bold tabular-nums text-white">
                ×{c.quantity}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
