"use client";

import { Fragment, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronDown, Search } from "lucide-react";
import { RangeFilter, type Range } from "../_nav/RangeFilter";
import { rupee, formatMealLabel } from "@/lib/format";
import type {
  CustomerOutstandingRow,
  OutstandingOrder,
  RiderCashOrder,
  RiderCashRow,
  UpiVpaOutstandingRow,
} from "@/lib/db/ops";
import type { MealType } from "@/lib/db/types";
import type { UpiAccount } from "@/lib/upiVpa";
import { PaymentSettingsTab } from "./PaymentSettingsTab";

type Sub = "customers" | "weekly" | "monthly" | "drivers" | "upi";

export function CollectionsPanel({
  range,
  rangeFrom,
  rangeTo,
  customers,
  riders,
  upiVpas,
  upiAccounts,
  upiDailyLimit,
  vpaTotals,
}: {
  range: Range;
  rangeFrom: string;
  rangeTo: string;
  customers: CustomerOutstandingRow[];
  riders: RiderCashRow[];
  upiVpas: UpiVpaOutstandingRow[];
  upiAccounts: UpiAccount[];
  upiDailyLimit: number;
  vpaTotals: Record<string, number>;
}) {
  const [sub, setSub] = useState<Sub>("customers");

  const customerTotal = customers.reduce((s, c) => s + c.total, 0);
  const weeklyTotal = customers.reduce((s, c) => s + c.weekly_owed, 0);
  const monthlyTotal = customers.reduce((s, c) => s + c.monthly_owed, 0);
  const weeklyCount = customers.filter((c) => c.weekly_owed > 0).length;
  const monthlyCount = customers.filter((c) => c.monthly_owed > 0).length;
  const driverTotal = riders.reduce((s, r) => s + r.cash_held, 0);
  const upiTotal = upiVpas.reduce((s, v) => s + v.total, 0);
  // Active UPI accounts — offered when acknowledging a UPI receipt so the admin
  // records which account actually got the money (esp. for "Admin ordered").
  const vpaOptions = upiAccounts
    .filter((a) => a.active)
    .map((a) => ({ vpa: a.vpa, name: a.name ?? a.vpa }));

  return (
    <div className="space-y-5">
      <RangeFilter active={range} tab="collections" />

      {/* KPI summary cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SummaryCard
          label="Due from customers"
          amount={customerTotal}
          sub={`${customers.length} ${customers.length === 1 ? "customer" : "customers"}`}
          active={sub === "customers"}
          onClick={() => setSub("customers")}
        />
        <SummaryCard
          label="Held by drivers"
          amount={driverTotal}
          sub={`${riders.length} ${riders.length === 1 ? "driver" : "drivers"}`}
          active={sub === "drivers"}
          onClick={() => setSub("drivers")}
        />
        <SummaryCard
          label="UPI awaiting"
          amount={upiTotal}
          sub={`${upiVpas.length} ${upiVpas.length === 1 ? "account" : "accounts"}`}
          active={sub === "upi"}
          onClick={() => setSub("upi")}
        />
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-xl bg-muted/60 p-1">
        <SubTab label="Customers" active={sub === "customers"} onClick={() => setSub("customers")} />
        <SubTab
          label="Weekly"
          badge={weeklyCount > 0 ? rupee(weeklyTotal) : undefined}
          active={sub === "weekly"}
          onClick={() => setSub("weekly")}
        />
        <SubTab
          label="Monthly"
          badge={monthlyCount > 0 ? rupee(monthlyTotal) : undefined}
          active={sub === "monthly"}
          onClick={() => setSub("monthly")}
        />
        <SubTab label="Drivers" active={sub === "drivers"} onClick={() => setSub("drivers")} />
        <SubTab label="UPI accounts" active={sub === "upi"} onClick={() => setSub("upi")} />
      </div>

      {sub === "customers" && <CustomersList customers={customers} />}
      {sub === "weekly" && <CustomersList customers={customers} lens="weekly" />}
      {sub === "monthly" && <CustomersList customers={customers} lens="monthly" />}
      {sub === "drivers" && <DriversList riders={riders} />}
      {sub === "upi" && (
        <div className="space-y-5">
          <UpiVpasList vpas={upiVpas} vpaOptions={vpaOptions} />
          <div>
            <h3 className="mb-3 text-sm font-bold uppercase tracking-wider text-muted-foreground">
              UPI account settings
            </h3>
            <PaymentSettingsTab
              accounts={upiAccounts}
              dailyLimit={upiDailyLimit}
              vpaTotals={vpaTotals}
            />
          </div>
        </div>
      )}

      {/* Range hint at the bottom for clarity */}
      <p className="text-[11px] text-muted-foreground">
        {range === "all"
          ? "Showing all-time outstanding balances."
          : `Showing meal_date ${rangeFrom} → ${rangeTo}.`}
      </p>
    </div>
  );
}

function SummaryCard({
  label,
  amount,
  sub,
  active,
  onClick,
}: {
  label: string;
  amount: number;
  sub: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "rounded-2xl border p-4 text-left transition",
        active
          ? "border-foreground bg-foreground text-white shadow-md"
          : "border-border bg-white text-foreground hover:border-foreground/40",
      ].join(" ")}
    >
      <div className="text-[10px] font-bold uppercase tracking-[0.18em] opacity-70">
        {label}
      </div>
      <div className="mt-1 text-2xl font-bold tabular-nums">{rupee(amount)}</div>
      <div className="mt-0.5 text-xs opacity-70">{sub}</div>
    </button>
  );
}

function SubTab({
  label,
  badge,
  active,
  onClick,
}: {
  label: string;
  badge?: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold transition",
        active
          ? "bg-foreground text-white shadow-sm"
          : "text-foreground/65 hover:bg-white/60 hover:text-foreground",
      ].join(" ")}
    >
      {label}
      {badge && (
        <span
          className={[
            "rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
            active ? "bg-white/20 text-white" : "bg-amber-100 text-amber-800",
          ].join(" ")}
        >
          {badge}
        </span>
      )}
    </button>
  );
}

// ── Customers sub-tab ───────────────────────────────────────────────────────

function CustomersList({
  customers,
  lens,
}: {
  customers: CustomerOutstandingRow[];
  /** Narrow to a single plan — its own sub-tab shows only those dues. */
  lens?: "weekly" | "monthly";
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  // "By campaign" regroups the master list by delivery day; only offered on the
  // all-buckets Customers tab, not the weekly/monthly lenses.
  const [view, setView] = useState<"customer" | "campaign">("customer");
  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // With a lens, show that plan's amount + only its orders; otherwise the full due.
  const amountFor = (c: CustomerOutstandingRow) =>
    lens === "weekly" ? c.weekly_owed : lens === "monthly" ? c.monthly_owed : c.total;
  const ordersFor = (c: CustomerOutstandingRow) =>
    lens ? c.orders.filter((o) => o.bucket === lens) : c.orders;

  const rows = lens ? customers.filter((c) => amountFor(c) > 0) : customers;

  if (rows.length === 0) {
    const label = lens ?? "customer";
    return (
      <div className="rounded-xl border border-dashed border-border bg-muted/30 px-5 py-10 text-center text-sm text-muted-foreground">
        No pending {label} collections 🎉
      </div>
    );
  }

  // Filter by customer name or phone so a specific person is easy to find in a
  // long outstanding list.
  const q = query.trim().toLowerCase();
  const filtered = q
    ? rows.filter(
        (c) =>
          (c.customer_name ?? "").toLowerCase().includes(q) ||
          (c.customer_phone ?? "").toLowerCase().includes(q),
      )
    : rows;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search customer name or phone"
            className="h-10 w-full rounded-md border border-input bg-white pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand-green/40 sm:w-80"
            aria-label="Search customers"
          />
        </div>
        {!lens && <ViewToggle view={view} onChange={setView} />}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-muted/30 px-5 py-8 text-center text-sm text-muted-foreground">
          No customer matches “{query.trim()}”.
        </div>
      ) : !lens && view === "campaign" ? (
        <CampaignPendingList customers={filtered} />
      ) : (
        <>
      {/* Desktop table */}
      <div className="hidden overflow-hidden rounded-xl border border-border bg-white md:block">
        <table className="w-full text-sm tabular-nums">
          <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="w-8 px-3 py-3" />
              <th className="px-3 py-3 font-semibold">Customer</th>
              <th className="px-3 py-3 font-semibold">Phone</th>
              <th className="px-3 py-3 text-right font-semibold">Due</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filtered.map((c) => {
              const isOpen = expanded.has(c.customer_id);
              return (
                <Fragment key={c.customer_id}>
                  <tr
                    onClick={() => toggle(c.customer_id)}
                    className="cursor-pointer hover:bg-muted/30"
                  >
                    <td className="px-3 py-3 align-top">
                      <ChevronDown
                        className={`h-4 w-4 text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`}
                      />
                    </td>
                    <td className="px-3 py-3 align-top font-medium">
                      {c.customer_name ?? "—"}
                    </td>
                    <td className="px-3 py-3 align-top text-muted-foreground">
                      {c.customer_phone}
                    </td>
                    <td className="px-3 py-3 align-top text-right font-bold text-amber-700">
                      {rupee(amountFor(c))}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="bg-muted/15">
                      <td colSpan={4} className="px-3 pb-4 pt-2">
                        <CustomerOrderList orders={ordersFor(c)} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile card list */}
      <ul className="space-y-2 md:hidden">
        {filtered.map((c) => {
          const isOpen = expanded.has(c.customer_id);
          return (
            <li
              key={c.customer_id}
              className="overflow-hidden rounded-xl border border-border bg-white"
            >
              <button
                type="button"
                onClick={() => toggle(c.customer_id)}
                className="flex w-full items-center gap-3 px-3 py-3 text-left"
              >
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">
                    {c.customer_name ?? "—"}
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                    {c.customer_phone}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-base font-bold tabular-nums text-amber-700">
                    {rupee(amountFor(c))}
                  </div>
                </div>
              </button>
              {isOpen && (
                <div className="border-t border-border bg-muted/15 px-2 pb-3 pt-2">
                  <CustomerOrderList orders={ordersFor(c)} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
        </>
      )}
    </div>
  );
}

function ViewToggle({
  view,
  onChange,
}: {
  view: "customer" | "campaign";
  onChange: (v: "customer" | "campaign") => void;
}) {
  return (
    <div className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-white p-0.5 text-xs font-semibold">
      {(["customer", "campaign"] as const).map((v) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          className={[
            "rounded-md px-3 py-1.5 transition",
            view === v
              ? "bg-foreground text-white"
              : "text-muted-foreground hover:text-foreground",
          ].join(" ")}
        >
          {v === "customer" ? "By customer" : "By campaign"}
        </button>
      ))}
    </div>
  );
}

/**
 * Regroups the outstanding set by campaign (menu) → customers → their pending
 * orders. Grouped on menu_id (not meal_date) because two menus can share a date.
 */
function CampaignPendingList({ customers }: { customers: CustomerOutstandingRow[] }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  type CampCustomer = {
    customer_id: string;
    name: string | null;
    phone: string;
    due: number;
    orders: OutstandingOrder[];
  };
  type Camp = {
    menu_id: string;
    title: string;
    meal_date: string;
    meal_type: string;
    due: number;
    customers: Map<string, CampCustomer>;
  };
  const byMenu = new Map<string, Camp>();
  for (const c of customers) {
    for (const o of c.orders) {
      let camp = byMenu.get(o.menu_id);
      if (!camp) {
        camp = {
          menu_id: o.menu_id,
          title: o.menu_title,
          meal_date: o.meal_date,
          meal_type: o.meal_type,
          due: 0,
          customers: new Map(),
        };
        byMenu.set(o.menu_id, camp);
      }
      camp.due += o.due;
      let cc = camp.customers.get(c.customer_id);
      if (!cc) {
        cc = {
          customer_id: c.customer_id,
          name: c.customer_name,
          phone: c.customer_phone,
          due: 0,
          orders: [],
        };
        camp.customers.set(c.customer_id, cc);
      }
      cc.due += o.due;
      cc.orders.push(o);
    }
  }
  // Newest campaign first, then largest due.
  const camps = [...byMenu.values()].sort(
    (a, b) => b.meal_date.localeCompare(a.meal_date) || b.due - a.due,
  );

  if (camps.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-muted/30 px-5 py-8 text-center text-sm text-muted-foreground">
        Nothing pending.
      </div>
    );
  }

  return (
    <ul className="space-y-2">
      {camps.map((camp) => {
        const isOpen = expanded.has(camp.menu_id);
        const custs = [...camp.customers.values()].sort((a, b) => b.due - a.due);
        return (
          <li
            key={camp.menu_id}
            className="overflow-hidden rounded-xl border border-border bg-white"
          >
            <button
              type="button"
              onClick={() => toggle(camp.menu_id)}
              className="flex w-full items-center gap-3 px-3 py-3 text-left"
            >
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">{camp.title}</div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {formatMealLabel(camp.meal_type as MealType)} · {camp.meal_date} ·{" "}
                  {custs.length} {custs.length === 1 ? "customer" : "customers"}
                </div>
              </div>
              <div className="shrink-0 text-base font-bold tabular-nums text-amber-700">
                {rupee(camp.due)}
              </div>
            </button>
            {isOpen && (
              <div className="space-y-3 border-t border-border bg-muted/15 px-2 pb-3 pt-2">
                {custs.map((cc) => (
                  <div key={cc.customer_id} className="space-y-2">
                    <div className="flex items-center justify-between gap-2 px-1 text-xs font-semibold">
                      <span className="min-w-0 truncate">
                        {cc.name ?? "—"}{" "}
                        <span className="font-mono font-normal text-muted-foreground">
                          {cc.phone}
                        </span>
                      </span>
                      <span className="shrink-0 tabular-nums text-amber-700">
                        {rupee(cc.due)}
                      </span>
                    </div>
                    <div className="space-y-2 md:ml-3">
                      {cc.orders.map((o) => (
                        <OrderAcknowledgeRow
                          key={o.order_id}
                          orderId={o.order_id}
                          mealDate={o.meal_date}
                          mealType={o.meal_type as MealType}
                          items={o.items}
                          due={o.due}
                          bucket={o.bucket}
                          method={o.bucket === "upi_awaiting" ? "upi" : "cash"}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function CustomerOrderList({ orders }: { orders: OutstandingOrder[] }) {
  if (orders.length === 0) {
    return (
      <div className="text-xs text-muted-foreground md:ml-8">
        Nothing to acknowledge.
      </div>
    );
  }
  return (
    <div className="space-y-2 md:ml-8">
      {orders.map((o) => (
        <OrderAcknowledgeRow
          key={o.order_id}
          orderId={o.order_id}
          mealDate={o.meal_date}
          mealType={o.meal_type as MealType}
          items={o.items}
          due={o.due}
          bucket={o.bucket}
          method={o.bucket === "upi_awaiting" ? "upi" : "cash"}
        />
      ))}
    </div>
  );
}

// ── Drivers sub-tab ─────────────────────────────────────────────────────────

function DriversList({ riders }: { riders: RiderCashRow[] }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  if (riders.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-muted/30 px-5 py-10 text-center text-sm text-muted-foreground">
        No driver is holding cash right now.
      </div>
    );
  }
  return (
    <>
      {/* Desktop table */}
      <div className="hidden overflow-hidden rounded-xl border border-border bg-white md:block">
        <table className="w-full text-sm tabular-nums">
          <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="w-8 px-3 py-3" />
              <th className="px-3 py-3 font-semibold">Driver</th>
              <th className="px-3 py-3 font-semibold">Stops</th>
              <th className="px-3 py-3 text-right font-semibold">Cash held</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {riders.map((r) => {
              const isOpen = expanded.has(r.rider_id);
              return (
                <Fragment key={r.rider_id}>
                  <tr
                    onClick={() => toggle(r.rider_id)}
                    className="cursor-pointer hover:bg-muted/30"
                  >
                    <td className="px-3 py-3 align-top">
                      <ChevronDown
                        className={`h-4 w-4 text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`}
                      />
                    </td>
                    <td className="px-3 py-3 align-top">
                      <div className="font-medium">{r.rider_name}</div>
                      <div className="text-xs text-muted-foreground">{r.phone}</div>
                    </td>
                    <td className="px-3 py-3 align-top text-muted-foreground">
                      {r.stops}
                    </td>
                    <td className="px-3 py-3 align-top text-right font-bold text-amber-700">
                      {rupee(r.cash_held)}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="bg-muted/15">
                      <td colSpan={4} className="px-3 pb-4 pt-2">
                        <DriverOrderList orders={r.orders} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile card list */}
      <ul className="space-y-2 md:hidden">
        {riders.map((r) => {
          const isOpen = expanded.has(r.rider_id);
          return (
            <li
              key={r.rider_id}
              className="overflow-hidden rounded-xl border border-border bg-white"
            >
              <button
                type="button"
                onClick={() => toggle(r.rider_id)}
                className="flex w-full items-center gap-3 px-3 py-3 text-left"
              >
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{r.rider_name}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {r.phone} · {r.stops} {r.stops === 1 ? "stop" : "stops"}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-base font-bold tabular-nums text-amber-700">
                    {rupee(r.cash_held)}
                  </div>
                </div>
              </button>
              {isOpen && (
                <div className="border-t border-border bg-muted/15 px-2 pb-3 pt-2">
                  <DriverOrderList orders={r.orders} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function DriverOrderList({ orders }: { orders: RiderCashOrder[] }) {
  if (orders.length === 0) {
    return (
      <div className="text-xs text-muted-foreground md:ml-8">
        No orders with cash on hand.
      </div>
    );
  }
  return (
    <div className="space-y-2 md:ml-8">
      {orders.map((o) => (
        <OrderAcknowledgeRow
          key={o.order_id}
          orderId={o.order_id}
          mealDate={o.meal_date}
          mealType={o.meal_type as MealType}
          items={o.items}
          due={o.total}
          bucket="cod"
          method="cash"
          extraTopline={
            <span className="text-muted-foreground">
              {o.customer_name ?? "—"} · {o.customer_phone}
            </span>
          }
        />
      ))}
    </div>
  );
}

// ── UPI accounts sub-tab ────────────────────────────────────────────────────

type VpaOption = { vpa: string; name: string };

function UpiVpasList({
  vpas,
  vpaOptions,
}: {
  vpas: UpiVpaOutstandingRow[];
  vpaOptions: VpaOption[];
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  if (vpas.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-muted/30 px-5 py-10 text-center text-sm text-muted-foreground">
        No orders awaiting UPI verification in this range.
      </div>
    );
  }
  return (
    <>
      {/* Desktop table */}
      <div className="hidden overflow-hidden rounded-xl border border-border bg-white md:block">
        <table className="w-full text-sm tabular-nums">
          <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="w-8 px-3 py-3" />
              <th className="px-3 py-3 font-semibold">UPI account</th>
              <th className="px-3 py-3 font-semibold">Customers</th>
              <th className="px-3 py-3 font-semibold">Orders</th>
              <th className="px-3 py-3 text-right font-semibold">Awaiting</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {vpas.map((v) => {
              const isOpen = expanded.has(v.vpa);
              return (
                <Fragment key={v.vpa}>
                  <tr
                    onClick={() => toggle(v.vpa)}
                    className="cursor-pointer hover:bg-muted/30"
                  >
                    <td className="px-3 py-3 align-top">
                      <ChevronDown
                        className={`h-4 w-4 text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`}
                      />
                    </td>
                    <td className="px-3 py-3 align-top font-mono text-xs">{v.vpa}</td>
                    <td className="px-3 py-3 align-top text-muted-foreground">
                      {v.customer_count}
                    </td>
                    <td className="px-3 py-3 align-top text-muted-foreground">
                      {v.order_count}
                    </td>
                    <td className="px-3 py-3 align-top text-right font-bold text-amber-700">
                      {rupee(v.total)}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="bg-muted/15">
                      <td colSpan={5} className="px-3 pb-4 pt-2">
                        <UpiOrderList orders={v.orders} vpaOptions={vpaOptions} defaultVpa={v.vpa} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile card list */}
      <ul className="space-y-2 md:hidden">
        {vpas.map((v) => {
          const isOpen = expanded.has(v.vpa);
          return (
            <li
              key={v.vpa}
              className="overflow-hidden rounded-xl border border-border bg-white"
            >
              <button
                type="button"
                onClick={() => toggle(v.vpa)}
                className="flex w-full items-center gap-3 px-3 py-3 text-left"
              >
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-mono text-xs font-semibold">{v.vpa}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {v.customer_count} {v.customer_count === 1 ? "customer" : "customers"} ·{" "}
                    {v.order_count} {v.order_count === 1 ? "order" : "orders"}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-base font-bold tabular-nums text-amber-700">
                    {rupee(v.total)}
                  </div>
                </div>
              </button>
              {isOpen && (
                <div className="border-t border-border bg-muted/15 px-2 pb-3 pt-2">
                  <UpiOrderList orders={v.orders} vpaOptions={vpaOptions} defaultVpa={v.vpa} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function UpiOrderList({
  orders,
  vpaOptions,
  defaultVpa,
}: {
  orders: UpiVpaOutstandingRow["orders"];
  vpaOptions: VpaOption[];
  defaultVpa: string;
}) {
  if (orders.length === 0) {
    return (
      <div className="text-xs text-muted-foreground md:ml-8">
        Nothing to verify.
      </div>
    );
  }
  // Pre-select the group's VPA only if it's a real account (customer orders);
  // the "Admin ordered" group's label isn't a real VPA, so leave it unset.
  const presetVpa = vpaOptions.some((o) => o.vpa === defaultVpa) ? defaultVpa : "";
  return (
    <div className="space-y-2 md:ml-8">
      {orders.map((o) => (
        <OrderAcknowledgeRow
          key={o.order_id}
          orderId={o.order_id}
          mealDate={o.meal_date}
          mealType={o.meal_type as MealType}
          items={o.items}
          due={o.due}
          bucket="upi_awaiting"
          method="upi"
          vpaOptions={vpaOptions}
          defaultVpa={presetVpa}
          extraTopline={
            <span className="text-muted-foreground">
              {o.customer_name ?? "—"} · {o.customer_phone}
              {o.upi_utr && (
                <>
                  <span className="mx-1.5 text-foreground/30">·</span>
                  <span className="font-mono">UTR {o.upi_utr}</span>
                </>
              )}
            </span>
          }
        />
      ))}
    </div>
  );
}

// ── Shared row with Acknowledge CTA ─────────────────────────────────────────

function OrderAcknowledgeRow({
  orderId,
  mealDate,
  mealType,
  items,
  due,
  bucket,
  method,
  extraTopline,
  vpaOptions,
  defaultVpa,
}: {
  orderId: string;
  mealDate: string;
  mealType: MealType;
  items: { label: string; quantity: number }[];
  due: number;
  bucket: OutstandingOrder["bucket"];
  method: "cash" | "upi";
  extraTopline?: React.ReactNode;
  /** When set + method is upi, the admin can record which account received it. */
  vpaOptions?: VpaOption[];
  defaultVpa?: string;
}) {
  const router = useRouter();
  const [hidden, setHidden] = useState(false);
  const [vpa, setVpa] = useState(defaultVpa ?? "");
  const hasVpaPicker = !!vpaOptions && vpaOptions.length > 0;
  // Which method is mid-save (null = idle) — drives the per-button spinner.
  const [saving, setSaving] = useState<null | "cash" | "upi">(null);
  const [error, setError] = useState<string | null>(null);

  async function markPaid(payMethod: "cash" | "upi") {
    if (
      !window.confirm(
        `Mark ${rupee(due)} as paid by ${payMethod === "upi" ? "UPI" : "cash"}? It will move out of Collections.`,
      )
    ) {
      return;
    }
    setSaving(payMethod);
    setError(null);
    const res = await fetch("/api/admin/payments/acknowledge-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        order_id: orderId,
        method: payMethod,
        ...(payMethod === "upi" && hasVpaPicker && vpa ? { vpa } : {}),
      }),
    });
    const body = await res.json().catch(() => ({}));
    setSaving(null);
    if (!res.ok) {
      setError(body.error ?? "Could not save this payment.");
      return;
    }
    // Hide locally for instant feedback, then ask the server for fresh totals.
    setHidden(true);
    router.refresh();
  }

  if (hidden) return null;

  return (
    <div className="rounded-xl border border-border bg-white px-3 py-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-foreground">
            <span className="tabular-nums">{mealDate}</span>
            <span className="text-muted-foreground">·</span>
            <span>{formatMealLabel(mealType)}</span>
            <BucketChip bucket={bucket} />
          </div>
          {extraTopline && <div className="mt-0.5 text-[11px]">{extraTopline}</div>}
          {items.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-xs text-foreground/85">
              {items.map((it, i) => (
                <li key={i}>
                  <span className="font-semibold tabular-nums">{it.quantity}×</span> {it.label}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="shrink-0 text-right text-base font-bold tabular-nums text-amber-700">
          {rupee(due)}
        </div>
      </div>

      {hasVpaPicker && (
        <select
          value={vpa}
          onChange={(e) => setVpa(e.target.value)}
          aria-label="UPI account that received this payment"
          className="mt-2 w-full rounded-md border border-input bg-white px-2 py-1.5 text-xs sm:max-w-[16rem]"
        >
          <option value="">Paid to… (UPI a/c)</option>
          {vpaOptions!.map((a) => (
            <option key={a.vpa} value={a.vpa}>
              {a.name} · {a.vpa}
            </option>
          ))}
        </select>
      )}

      {error && <div className="mt-1.5 text-xs text-danger">{error}</div>}

      <div className="mt-2 flex items-stretch gap-2">
        <PayButton
          label="Paid — UPI"
          tone="upi"
          emphasized={method === "upi"}
          busy={saving === "upi"}
          disabled={saving !== null}
          onClick={() => markPaid("upi")}
        />
        <PayButton
          label="Paid — Cash"
          tone="cash"
          emphasized={method === "cash"}
          busy={saving === "cash"}
          disabled={saving !== null}
          onClick={() => markPaid("cash")}
        />
      </div>
    </div>
  );
}

function PayButton({
  label,
  tone,
  emphasized,
  busy,
  disabled,
  onClick,
}: {
  label: string;
  tone: "upi" | "cash";
  /** The order's expected method — rendered filled to nudge the common choice. */
  emphasized: boolean;
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const palette =
    tone === "upi"
      ? {
          solid: "border-blue-600 bg-blue-600 text-white hover:bg-blue-700",
          outline: "border-blue-600 bg-white text-blue-700 hover:bg-blue-50",
        }
      : {
          solid: "border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700",
          outline: "border-emerald-600 bg-white text-emerald-700 hover:bg-emerald-50",
        };
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={[
        "inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition disabled:opacity-50",
        emphasized ? palette.solid : palette.outline,
      ].join(" ")}
    >
      <Check className="h-3.5 w-3.5" />
      {busy ? "Saving…" : label}
    </button>
  );
}

function BucketChip({ bucket }: { bucket: OutstandingOrder["bucket"] }) {
  const tone =
    bucket === "cod"
      ? "bg-amber-100 text-amber-800"
      : bucket === "upi_awaiting"
        ? "bg-blue-100 text-blue-800"
        : "bg-slate-100 text-slate-700";
  const label =
    bucket === "cod"
      ? "COD"
      : bucket === "weekly"
        ? "Weekly"
        : bucket === "monthly"
          ? "Monthly"
          : "UPI";
  return (
    <span className={`inline-block rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider ${tone}`}>
      {label}
    </span>
  );
}
