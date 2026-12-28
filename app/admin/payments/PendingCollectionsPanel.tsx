"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { rupee, formatMealLabel } from "@/lib/format";
import type {
  CustomerOutstandingRow,
  OutstandingOrder,
  RiderCashRow,
} from "@/lib/db/ops";
import type { MealType } from "@/lib/db/types";

type Sub = "customers" | "riders";

function daysSince(iso: string | null): number | null {
  if (!iso) return null;
  const [y, m, d] = iso.split("-").map(Number);
  const then = Date.UTC(y, m - 1, d);
  const todayIso = new Date().toISOString().slice(0, 10);
  const [ty, tm, td] = todayIso.split("-").map(Number);
  const today = Date.UTC(ty, tm - 1, td);
  return Math.max(0, Math.round((today - then) / 86400000));
}

export function PendingCollectionsPanel({
  customers,
  riders,
}: {
  customers: CustomerOutstandingRow[];
  riders: RiderCashRow[];
}) {
  const router = useRouter();
  const [sub, setSub] = useState<Sub>("customers");
  const [selectedCustomers, setSelectedCustomers] = useState<Set<string>>(new Set());
  const [selectedRiders, setSelectedRiders] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const customerTotal = customers.reduce((s, c) => s + c.total, 0);
  const riderTotal = riders.reduce((s, r) => s + r.cash_held, 0);
  const overall = customerTotal + riderTotal;

  // Reset selection on tab switch so we don't accidentally apply customer
  // selection to a rider action or vice versa.
  function switchSub(next: Sub) {
    setSub(next);
    setSelectedCustomers(new Set());
    setSelectedRiders(new Set());
    setMsg(null);
  }

  async function markCustomersPaid(ids: string[], total: number) {
    if (ids.length === 0) return;
    if (
      !window.confirm(
        `Mark ${ids.length} customer${ids.length === 1 ? "" : "s"} (${rupee(total)}) as paid in full? Each unpaid order will be settled with a cash payment.`,
      )
    )
      return;
    setBusy(true);
    setMsg(null);
    // Settle exactly the outstanding orders this panel counted into `total`.
    // The endpoint no longer accepts "every order for this customer".
    const orderIds = customers
      .filter((c) => ids.includes(c.customer_id))
      .flatMap((c) => c.orders.map((o) => o.order_id));
    if (orderIds.length === 0) {
      setBusy(false);
      setMsg("Nothing outstanding to settle for that selection.");
      return;
    }
    const res = await fetch("/api/admin/payments/mark-customer-paid", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customer_ids: ids, order_ids: orderIds, method: "cash" }),
    });
    setBusy(false);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg(body.error ?? "Mark paid failed.");
      return;
    }
    setMsg(`Settled ${body.settled} order${body.settled === 1 ? "" : "s"} · ${rupee(body.amount)} recorded.`);
    setSelectedCustomers(new Set());
    router.refresh();
  }

  async function markRidersHandover(ids: string[], total: number) {
    if (ids.length === 0) return;
    if (
      !window.confirm(
        `Confirm cash handover from ${ids.length} rider${ids.length === 1 ? "" : "s"} (${rupee(total)})? Their unreconciled cash will be marked received.`,
      )
    )
      return;
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/admin/payments/rider-handover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rider_ids: ids }),
    });
    setBusy(false);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg(body.error ?? "Handover failed.");
      return;
    }
    setMsg(
      `Reconciled ${body.reconciled} payment${body.reconciled === 1 ? "" : "s"} · ${body.settled} order${body.settled === 1 ? "" : "s"} settled.`,
    );
    setSelectedRiders(new Set());
    router.refresh();
  }

  const selectedCount = sub === "customers" ? selectedCustomers.size : selectedRiders.size;
  const selectedAmount =
    sub === "customers"
      ? customers.filter((c) => selectedCustomers.has(c.customer_id)).reduce((s, c) => s + c.total, 0)
      : riders.filter((r) => selectedRiders.has(r.rider_id)).reduce((s, r) => s + r.cash_held, 0);

  return (
    <section className="rounded-2xl border border-border bg-white">
      <header className="border-b border-border px-5 py-4">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          Pending collections
        </div>
        <div className="mt-1 flex items-baseline gap-3">
          <span
            className={`text-3xl font-bold tabular-nums ${
              overall > 0 ? "text-amber-700" : "text-emerald-700"
            }`}
          >
            {rupee(overall)}
          </span>
          <span className="text-sm text-muted-foreground">
            {customers.length} {customers.length === 1 ? "customer" : "customers"} ·{" "}
            {riders.length} {riders.length === 1 ? "rider" : "riders"} holding cash
          </span>
        </div>
        <div className="mt-3 inline-flex items-center gap-1 rounded-xl bg-muted/70 p-1">
          <SubTab
            active={sub === "customers"}
            onClick={() => switchSub("customers")}
            label="By customer"
            count={customers.length}
          />
          <SubTab
            active={sub === "riders"}
            onClick={() => switchSub("riders")}
            label="By rider"
            count={riders.length}
          />
        </div>
      </header>

      {msg && (
        <div className="border-b border-border bg-emerald-50/60 px-5 py-2 text-xs text-emerald-800">
          {msg}
        </div>
      )}

      {sub === "customers" ? (
        <CustomersTable
          customers={customers}
          selected={selectedCustomers}
          onToggle={(id) =>
            setSelectedCustomers((prev) => {
              const next = new Set(prev);
              if (next.has(id)) next.delete(id);
              else next.add(id);
              return next;
            })
          }
          onSelectAll={(ids) => setSelectedCustomers(new Set(ids))}
          onClear={() => setSelectedCustomers(new Set())}
          busy={busy}
          onMarkPaid={(c) => markCustomersPaid([c.customer_id], c.total)}
        />
      ) : (
        <RidersTable
          riders={riders}
          selected={selectedRiders}
          onToggle={(id) =>
            setSelectedRiders((prev) => {
              const next = new Set(prev);
              if (next.has(id)) next.delete(id);
              else next.add(id);
              return next;
            })
          }
          onSelectAll={(ids) => setSelectedRiders(new Set(ids))}
          onClear={() => setSelectedRiders(new Set())}
          busy={busy}
          onMarkHandover={(r) => markRidersHandover([r.rider_id], r.cash_held)}
        />
      )}

      {selectedCount > 0 && (
        <BulkBar
          count={selectedCount}
          amount={selectedAmount}
          busy={busy}
          actionLabel={sub === "customers" ? "Mark paid" : "Mark handover"}
          onClear={() => {
            setSelectedCustomers(new Set());
            setSelectedRiders(new Set());
          }}
          onAct={() => {
            if (sub === "customers") {
              markCustomersPaid([...selectedCustomers], selectedAmount);
            } else {
              markRidersHandover([...selectedRiders], selectedAmount);
            }
          }}
        />
      )}
    </section>
  );
}

function SubTab({
  active,
  onClick,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition",
        active
          ? "bg-foreground text-white shadow-sm"
          : "text-foreground/65 hover:bg-white/60 hover:text-foreground",
      ].join(" ")}
    >
      {label}
      <span
        className={[
          "rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none",
          active ? "bg-white/20 text-white" : "bg-foreground text-white",
        ].join(" ")}
      >
        {count}
      </span>
    </button>
  );
}

function CustomersTable({
  customers,
  selected,
  onToggle,
  onSelectAll,
  onClear,
  busy,
  onMarkPaid,
}: {
  customers: CustomerOutstandingRow[];
  selected: Set<string>;
  onToggle: (id: string) => void;
  onSelectAll: (ids: string[]) => void;
  onClear: () => void;
  busy: boolean;
  onMarkPaid: (c: CustomerOutstandingRow) => void;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  if (customers.length === 0) {
    return (
      <div className="px-5 py-10 text-center text-sm text-muted-foreground">
        No pending customer collections 🎉
      </div>
    );
  }
  const allSelected = customers.length > 0 && selected.size === customers.length;
  function toggleExpand(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm tabular-nums">
        <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
          <tr>
            <th className="w-10 px-3 py-3">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={(e) => {
                  if (e.target.checked) onSelectAll(customers.map((c) => c.customer_id));
                  else onClear();
                }}
                aria-label="Select all customers"
                className="h-4 w-4 cursor-pointer rounded border-border accent-foreground"
              />
            </th>
            <th className="w-8 px-1 py-3" />
            <th className="px-3 py-3 font-semibold">Customer</th>
            <th className="px-3 py-3 font-semibold">Breakdown</th>
            <th className="px-3 py-3 font-semibold">Aging</th>
            <th className="px-3 py-3 text-right font-semibold">Outstanding</th>
            <th className="w-20 px-3 py-3" />
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {customers.map((c) => {
            const days = daysSince(c.oldest_unpaid_date);
            const isSelected = selected.has(c.customer_id);
            const isOpen = expanded.has(c.customer_id);
            return (
              <Fragment key={c.customer_id}>
                <tr
                  onClick={(e) => {
                    // Don't toggle when the click originated on the checkbox,
                    // the Paid button, or any anchor inside the row.
                    const target = e.target as HTMLElement;
                    if (target.closest("input,button,a")) return;
                    toggleExpand(c.customer_id);
                  }}
                  className={`cursor-pointer ${isSelected ? "bg-brand-green/5" : "hover:bg-muted/30"}`}
                >
                  <td className="px-3 py-3 align-top">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => onToggle(c.customer_id)}
                      aria-label={`Select ${c.customer_name ?? c.customer_phone}`}
                      className="h-4 w-4 cursor-pointer rounded border-border accent-foreground"
                    />
                  </td>
                  <td className="px-1 py-3 align-top">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleExpand(c.customer_id);
                      }}
                      aria-expanded={isOpen}
                      aria-label={isOpen ? "Collapse orders" : "Expand orders"}
                      className="grid h-6 w-6 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <ChevronDown
                        className={`h-4 w-4 transition-transform ${isOpen ? "rotate-180" : ""}`}
                      />
                    </button>
                  </td>
                  <td className="px-3 py-3 align-top">
                    <div className="font-medium">{c.customer_name ?? "—"}</div>
                    <div className="text-xs text-muted-foreground">{c.customer_phone}</div>
                  </td>
                  <td className="px-3 py-3 align-top">
                    <div className="flex flex-wrap gap-1">
                      {c.cod_owed > 0 && (
                        <Chip label="COD" amount={c.cod_owed} tone="amber" />
                      )}
                      {c.weekly_owed > 0 && (
                        <Chip label="Weekly" amount={c.weekly_owed} tone="blue" />
                      )}
                      {c.monthly_owed > 0 && (
                        <Chip label="Monthly" amount={c.monthly_owed} tone="blue" />
                      )}
                      {c.upi_awaiting > 0 && (
                        <Chip label="UPI awaiting" amount={c.upi_awaiting} tone="muted" />
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-3 align-top">
                    {days != null ? (
                      <span
                        className={[
                          "inline-block rounded-full px-2 py-0.5 text-[11px] font-medium",
                          days >= 30
                            ? "bg-rose-100 text-rose-800"
                            : days >= 14
                              ? "bg-amber-100 text-amber-800"
                              : "bg-muted text-muted-foreground",
                        ].join(" ")}
                      >
                        {days} {days === 1 ? "day" : "days"}
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-3 py-3 align-top text-right font-bold text-amber-700">
                    {rupee(c.total)}
                  </td>
                  <td className="px-3 py-3 align-top text-right">
                    <button
                      type="button"
                      onClick={() => onMarkPaid(c)}
                      disabled={busy}
                      title="Mark as paid"
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-600 bg-white px-2 py-1 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-50"
                    >
                      <Check className="h-3 w-3" />
                      Paid
                    </button>
                  </td>
                </tr>
                {isOpen && (
                  <tr className="bg-muted/20">
                    <td colSpan={7} className="px-3 pb-4 pt-2">
                      <OrderBreakdownList orders={c.orders} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function OrderBreakdownList({ orders }: { orders: OutstandingOrder[] }) {
  if (orders.length === 0) {
    return (
      <div className="ml-9 px-4 py-3 text-xs text-muted-foreground">
        No order detail available.
      </div>
    );
  }
  return (
    <div className="ml-9">
      <table className="w-full text-xs tabular-nums">
        <thead className="text-left text-[10px] uppercase tracking-wider text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-semibold">Date</th>
            <th className="px-3 py-2 font-semibold">Meal</th>
            <th className="px-3 py-2 font-semibold">Items</th>
            <th className="px-3 py-2 font-semibold">Bucket</th>
            <th className="px-3 py-2 text-right font-semibold">Order total</th>
            <th className="px-3 py-2 text-right font-semibold">Due</th>
            <th className="w-16 px-3 py-2" />
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {orders.map((o) => (
            <tr key={o.order_id}>
              <td className="px-3 py-2 align-top">{o.meal_date}</td>
              <td className="px-3 py-2 align-top">{formatMealLabel(o.meal_type as MealType)}</td>
              <td className="px-3 py-2 align-top">
                {o.items.length === 0 ? (
                  <span className="text-muted-foreground">—</span>
                ) : (
                  <ul className="space-y-0.5">
                    {o.items.map((it, i) => (
                      <li key={i} className="text-foreground/80">
                        <span className="font-medium tabular-nums text-foreground">
                          {it.quantity}×
                        </span>{" "}
                        {it.label}
                      </li>
                    ))}
                  </ul>
                )}
              </td>
              <td className="px-3 py-2 align-top">
                <BucketChip bucket={o.bucket} />
              </td>
              <td className="px-3 py-2 align-top text-right text-muted-foreground">
                {rupee(o.total)}
              </td>
              <td className="px-3 py-2 align-top text-right font-bold text-amber-700">
                {rupee(o.due)}
              </td>
              <td className="px-3 py-2 align-top text-right">
                <Link
                  href={`/admin/orders?menu=all&id=${o.order_id}`}
                  className="text-brand-green hover:underline"
                >
                  View
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BucketChip({ bucket }: { bucket: OutstandingOrder["bucket"] }) {
  const tone =
    bucket === "cod"
      ? "bg-amber-100 text-amber-800"
      : bucket === "upi_awaiting"
        ? "bg-muted text-muted-foreground"
        : "bg-blue-100 text-blue-800";
  const label =
    bucket === "cod"
      ? "COD"
      : bucket === "weekly"
        ? "Weekly"
        : bucket === "monthly"
          ? "Monthly"
          : "UPI awaiting";
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-medium ${tone}`}>
      {label}
    </span>
  );
}

function RidersTable({
  riders,
  selected,
  onToggle,
  onSelectAll,
  onClear,
  busy,
  onMarkHandover,
}: {
  riders: RiderCashRow[];
  selected: Set<string>;
  onToggle: (id: string) => void;
  onSelectAll: (ids: string[]) => void;
  onClear: () => void;
  busy: boolean;
  onMarkHandover: (r: RiderCashRow) => void;
}) {
  if (riders.length === 0) {
    return (
      <div className="px-5 py-10 text-center text-sm text-muted-foreground">
        No rider is holding unreconciled cash 🎉
      </div>
    );
  }
  const allSelected = riders.length > 0 && selected.size === riders.length;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm tabular-nums">
        <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
          <tr>
            <th className="w-10 px-3 py-3">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={(e) => {
                  if (e.target.checked) onSelectAll(riders.map((r) => r.rider_id));
                  else onClear();
                }}
                aria-label="Select all riders"
                className="h-4 w-4 cursor-pointer rounded border-border accent-foreground"
              />
            </th>
            <th className="px-3 py-3 font-semibold">Rider</th>
            <th className="px-3 py-3 font-semibold">Stops</th>
            <th className="px-3 py-3 font-semibold">Unreconciled payments</th>
            <th className="px-3 py-3 text-right font-semibold">Cash held</th>
            <th className="w-28 px-3 py-3" />
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {riders.map((r) => {
            const isSelected = selected.has(r.rider_id);
            return (
              <tr
                key={r.rider_id}
                className={isSelected ? "bg-brand-green/5" : "hover:bg-muted/30"}
              >
                <td className="px-3 py-3 align-top">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => onToggle(r.rider_id)}
                    aria-label={`Select ${r.rider_name}`}
                    className="h-4 w-4 cursor-pointer rounded border-border accent-foreground"
                  />
                </td>
                <td className="px-3 py-3 align-top">
                  <div className="font-medium">{r.rider_name}</div>
                  <div className="text-xs text-muted-foreground">{r.phone}</div>
                </td>
                <td className="px-3 py-3 align-top">{r.stops}</td>
                <td className="px-3 py-3 align-top">{r.unreconciled_payment_count}</td>
                <td className="px-3 py-3 align-top text-right font-bold text-amber-700">
                  {rupee(r.cash_held)}
                </td>
                <td className="px-3 py-3 align-top text-right">
                  <button
                    type="button"
                    onClick={() => onMarkHandover(r)}
                    disabled={busy}
                    title="Mark cash handover"
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-600 bg-white px-2 py-1 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-50"
                  >
                    <Check className="h-3 w-3" />
                    Handover
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function BulkBar({
  count,
  amount,
  busy,
  actionLabel,
  onAct,
  onClear,
}: {
  count: number;
  amount: number;
  busy: boolean;
  actionLabel: string;
  onAct: () => void;
  onClear: () => void;
}) {
  return (
    <div className="fixed bottom-4 left-1/2 z-40 -translate-x-1/2">
      <div className="flex items-center gap-3 rounded-full border border-border bg-foreground px-4 py-2 text-white shadow-2xl shadow-foreground/30">
        <span className="text-sm font-semibold">
          {count} selected · {rupee(amount)}
        </span>
        <button
          type="button"
          onClick={onAct}
          disabled={busy}
          className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-600 disabled:opacity-50"
        >
          <Check className="h-3.5 w-3.5" />
          {actionLabel}
        </button>
        <button
          type="button"
          onClick={onClear}
          disabled={busy}
          className="grid h-7 w-7 place-items-center rounded-full text-white/70 hover:bg-white/10 hover:text-white disabled:opacity-50"
          aria-label="Clear selection"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function Chip({
  label,
  amount,
  tone,
}: {
  label: string;
  amount: number;
  tone: "amber" | "blue" | "muted";
}) {
  const cls =
    tone === "amber"
      ? "bg-amber-100 text-amber-800"
      : tone === "blue"
        ? "bg-blue-100 text-blue-800"
        : "bg-muted text-muted-foreground";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider ${cls}`}
    >
      <span>{label}</span>
      <span className="font-bold">{rupee(amount)}</span>
    </span>
  );
}
