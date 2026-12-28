"use client";

import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { Printer, X, MoreHorizontal, Pencil, RotateCcw } from "lucide-react";
import { Spinner } from "../_nav/PendingOverlay";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { rupee } from "@/lib/format";
import type { DateCount, OrderRow, MenuOption } from "@/lib/db/ops";
import type { MenuDetail } from "@/lib/db/menus";
import type { Rider } from "@/lib/db/riders";
import {
  COL_PARTNER,
  COL_PICKUP,
  COL_UNASSIGNED,
  assignTargetPatch,
  riderColumn,
  sortAssignableRiders,
} from "@/lib/deliveryAssign";
import {
  CANCEL_REASONS,
  type CancelReason,
  type DeliveryMethod,
  type DeliveryStatus,
  type MealType,
  type PaymentStatus,
} from "@/lib/db/types";
import { SegmentedTabs, LightTable, Th, Td, EmptyState } from "./_shared";
import { OrderEditor } from "./OrderEditor";
import { ScreenshotViewer } from "./ScreenshotViewer";

/** Rider plus their availability for the campaign currently being viewed. */
type RiderAvail = Rider & { available_today: boolean };

type Filter = {
  meal_date?: string;
  meal_type: MealType | "all";
  menu_id: string | "all";
  payment_status: PaymentStatus | "all";
  delivery_status: DeliveryStatus | "all";
  delivery_method: DeliveryMethod | "all";
  rider_id: string;
};

type Tab = "delivery" | "partner" | "pickup" | "admin" | "cancelled";

export function OrdersView({
  date,
  filter,
  orders,
  menus: _menus,
  riders,
  datesWithOrders: _datesWithOrders,
  activeMenu,
  collectedByOrderId,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  isFullAdmin: _isFullAdmin = true,
}: {
  date: string;
  filter: Filter;
  orders: OrderRow[];
  menus: MenuOption[];
  riders: RiderAvail[];
  datesWithOrders: DateCount[];
  /** Hydrated menu (items + combos) when admin is drilling into one campaign;
   *  null on the campaign-list / multi-menu day view. */
  activeMenu: MenuDetail | null;
  /** Sum of `payments.amount` per order — what the rider has already collected. */
  collectedByOrderId: Record<string, number>;
  /** Reserved for hiding mutation controls in future revisions. */
  isFullAdmin?: boolean;
}) {
  const router = useRouter();
  const sp = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<Tab>("delivery");
  const [editingOrder, setEditingOrder] = useState<OrderRow | null>(null);
  const [pincodeFilter, setPincodeFilter] = useState<string>("all");
  /**
   * Money and fulfilment, filtered separately because they answer different
   * questions on the same roster: who still owes, and what is still to go out.
   * "Paid" follows the same collapse as the row chips — paid / received /
   * handover all mean the money is in, while cod, weekly and monthly are still
   * owed however the customer will eventually settle.
   */
  const [paidFilter, setPaidFilter] = useState<"all" | "paid" | "unpaid">("all");
  const [deliveredFilter, setDeliveredFilter] = useState<"all" | "delivered" | "pending">("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkPending, setBulkPending] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);

  // Switching tabs / campaigns / filters resets the selection so it can't
  // bleed across views of different order sets.
  useEffect(() => {
    setSelectedIds(new Set());
    setBulkError(null);
  }, [
    tab,
    filter.menu_id,
    filter.meal_date,
    filter.rider_id,
    pincodeFilter,
    paidFilter,
    deliveredFilter,
  ]);

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function selectAll(ids: string[]) {
    setSelectedIds(new Set(ids));
  }
  function clearSelection() {
    setSelectedIds(new Set());
  }

  async function applyBulk(patch: Record<string, unknown>) {
    if (selectedIds.size === 0) return;
    setBulkPending(true);
    setBulkError(null);
    const res = await fetch("/api/admin/orders/bulk-update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order_ids: [...selectedIds], patch }),
    });
    const body = await res.json().catch(() => ({}));
    setBulkPending(false);
    if (!res.ok) {
      setBulkError(body.error ?? "Bulk update failed.");
      return;
    }
    if ((body.failed ?? 0) > 0) {
      setBulkError(`${body.failed} order(s) failed to update.`);
    }
    setSelectedIds(new Set());
    router.refresh();
  }

  // Pincode dropdown options — derived from the orders we actually have so
  // it always reflects the current campaign + tab counts.
  const pincodeOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const o of orders) {
      if (o.delivery_status === "canceled") continue;
      const k = (o.pincode ?? "").trim();
      if (!k) continue;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [orders]);

  // Background poll so rider-side updates (mark-delivered, cash recorded)
  // flow into the admin view without a manual reload. router.refresh() re-runs
  // the server component; cheap because of force-dynamic + small queries.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [router]);

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(sp.toString());
    if (!value || value === "all") next.delete(key);
    else next.set(key, value);
    startTransition(() => router.replace(`/admin/orders?${next.toString()}`));
  }

  const matchesFilters = (o: OrderRow) => {
    if (search) {
      const haystack = (
        o.customer.name +
        " " +
        o.customer.phone +
        " " +
        (o.pincode ?? "")
      ).toLowerCase();
      if (!haystack.includes(search.toLowerCase())) return false;
    }
    if (pincodeFilter !== "all" && o.pincode !== pincodeFilter) return false;
    if (paidFilter !== "all") {
      const isPaid = paymentBucket(o.payment_status) !== "pending";
      if (paidFilter === "paid" ? !isPaid : isPaid) return false;
    }
    if (deliveredFilter !== "all") {
      const done = o.delivery_status === "delivered";
      if (deliveredFilter === "delivered" ? !done : done) return false;
    }
    return true;
  };

  const allActive = orders.filter(
    (o) => o.delivery_status !== "canceled" && matchesFilters(o),
  );
  // Partner (Porter / Uber / Dunzo) hand-offs get their own tab, separate from
  // our in-house riders. Anything not pickup and not partner is in-house.
  const partner = allActive.filter((o) => o.delivery_method === "home_partner");
  const pickup = allActive.filter((o) => o.delivery_method === "pickup");
  const delivery = allActive.filter(
    (o) => o.delivery_method !== "pickup" && o.delivery_method !== "home_partner",
  );
  // Admin-placed (call-in / WhatsApp) orders — a cross-cutting view of orders
  // the admin entered on the customer's behalf, regardless of fulfilment method.
  const adminPlaced = allActive.filter((o) => o.source === "admin");
  const cancelled = orders.filter(
    (o) => o.delivery_status === "canceled" && matchesFilters(o),
  );

  const visible: OrderRow[] =
    tab === "delivery"
      ? delivery
      : tab === "partner"
        ? partner
        : tab === "pickup"
          ? pickup
          : tab === "admin"
            ? adminPlaced
            : cancelled;
  const tabTotal =
    tab === "cancelled" ? 0 : visible.reduce((s, o) => s + Number(o.total), 0);

  // Stats for the kitchen-manager overview strip — computed off the
  // non-cancelled set so the numbers match what's actually being cooked.
  const grossActive = allActive.reduce((s, o) => s + Number(o.total), 0);
  const collectedActive = allActive.reduce(
    (s, o) => s + (collectedByOrderId[o.id] ?? 0),
    0,
  );
  const prepaidActive = allActive
    .filter((o) => o.payment_status === "paid")
    .reduce((s, o) => s + Number(o.total), 0);
  const outstandingActive = Math.max(0, grossActive - collectedActive - prepaidActive);
  const outForDelivery = delivery.filter((o) => o.delivery_status === "out").length;
  const deliveredCount = allActive.filter((o) => o.delivery_status === "delivered").length;

  // Print URL: scope to this campaign + tab + selected rider.
  const printQs = new URLSearchParams({
    date,
    ...(filter.menu_id !== "all" ? { menu: filter.menu_id } : {}),
    ...(tab === "pickup" ? { method: "pickup" } : {}),
    ...(tab === "delivery" ? { method: "home_inhouse" } : {}),
    ...(tab === "partner" ? { method: "home_partner" } : {}),
    ...(tab === "admin" ? { source: "admin" } : {}),
    ...(filter.rider_id && filter.rider_id !== "all" ? { rider: filter.rider_id } : {}),
  }).toString();

  const printingRider =
    filter.rider_id && filter.rider_id !== "all" && filter.rider_id !== "unassigned"
      ? riders.find((r) => r.id === filter.rider_id)?.name
      : filter.rider_id === "unassigned"
        ? "Unassigned"
        : null;

  // When rows are ticked, the Print button prints ONLY the selection (any
  // count); otherwise it prints the whole visible tab as before.
  const hasSelection = selectedIds.size > 0;
  const printHref = hasSelection
    ? `/admin/orders/print?${printQs}&ids=${[...selectedIds].join(",")}`
    : `/admin/orders/print?${printQs}`;
  const printLabel = hasSelection
    ? `Print ${selectedIds.size} selected`
    : printingRider
      ? `Print ${printingRider}'s (${visible.length})`
      : `Print ${tab} (${visible.length})`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, phone or pincode"
          className="h-10 w-full sm:w-72"
        />
        <select
          value={filter.rider_id}
          onChange={(e) => setParam("rider", e.target.value)}
          className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm sm:w-auto"
          aria-label="Filter by rider"
        >
          <option value="all">All riders</option>
          <option value="unassigned">Unassigned</option>
          {riders.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        {pincodeOptions.length > 0 && (
          <select
            value={pincodeFilter}
            onChange={(e) => setPincodeFilter(e.target.value)}
            className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm sm:w-auto"
            aria-label="Filter by area / pincode"
          >
            <option value="all">All areas</option>
            {pincodeOptions.map(([pin, count]) => (
              <option key={pin} value={pin}>
                {pin} · {count}
              </option>
            ))}
          </select>
        )}
        <select
          value={paidFilter}
          onChange={(e) => setPaidFilter(e.target.value as typeof paidFilter)}
          className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm sm:w-auto"
          aria-label="Filter by payment"
        >
          <option value="all">Paid &amp; unpaid</option>
          <option value="paid">Paid only</option>
          <option value="unpaid">Not paid</option>
        </select>
        <select
          value={deliveredFilter}
          onChange={(e) => setDeliveredFilter(e.target.value as typeof deliveredFilter)}
          className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm sm:w-auto"
          aria-label="Filter by delivery"
        >
          <option value="all">All stops</option>
          <option value="delivered">Delivered</option>
          <option value="pending">Not delivered</option>
        </select>
        {tab !== "cancelled" && (
          <Link
            href={printHref}
            target="_blank"
            className="ml-auto inline-flex h-10 items-center gap-2 rounded-md border border-brand-green px-4 text-sm font-medium text-brand-green hover:bg-brand-green/5"
          >
            <Printer className="h-4 w-4" />
            {printLabel}
          </Link>
        )}
      </div>

      <KitchenStats
        deliveryCount={delivery.length}
        partnerCount={partner.length}
        pickupCount={pickup.length}
        outForDeliveryCount={outForDelivery}
        deliveredCount={deliveredCount}
        gross={grossActive}
        collected={collectedActive + prepaidActive}
        outstanding={outstandingActive}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs<Tab>
          tabs={[
            { key: "delivery", label: "Delivery", count: delivery.length },
            { key: "partner", label: "Partner", count: partner.length },
            { key: "pickup", label: "Pickup", count: pickup.length },
            { key: "admin", label: "Admin Orders", count: adminPlaced.length },
            { key: "cancelled", label: "Cancelled", count: cancelled.length },
          ]}
          active={tab}
          onChange={setTab}
        />
        <div className="text-sm text-muted-foreground">
          {tab === "cancelled" ? (
            <>{cancelled.length} cancelled · not counted in totals</>
          ) : (
            <>
              {visible.length} {tab} · {rupee(tabTotal)}
            </>
          )}
          {isPending && (
            <span className="ml-2 inline-flex items-center gap-1 text-xs font-medium text-brand-green">
              <Spinner className="h-3 w-3" />
              Loading…
            </span>
          )}
        </div>
      </div>

      {selectedIds.size > 0 && tab !== "cancelled" && (
        <BulkActionsBar
          count={selectedIds.size}
          tab={tab === "admin" ? "delivery" : tab}
          riders={riders}
          pending={bulkPending}
          error={bulkError}
          onAssign={(targetCol) => applyBulk(assignTargetPatch(targetCol))}
          onSetDeliveryStatus={(s) => applyBulk({ delivery_status: s })}
          onSetPaymentStatus={(s) => applyBulk({ payment_status: s })}
          onClear={clearSelection}
        />
      )}

      {visible.length === 0 ? (
        <EmptyState
          text={
            tab === "delivery"
              ? "No home-delivery orders for this campaign."
              : tab === "partner"
                ? "No partner (Porter / Uber / Dunzo) orders for this campaign."
                : tab === "pickup"
                  ? "No pickup orders for this campaign."
                  : tab === "admin"
                    ? "No admin-placed orders for this campaign."
                    : "No cancelled orders."
          }
        />
      ) : tab === "delivery" || tab === "partner" || tab === "admin" ? (
        <DeliveryTable
          rows={visible}
          riders={riders}
          printQsBase={printQs}
          onEdit={(o) => setEditingOrder(o)}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelect}
          onSelectAll={selectAll}
          onClearSelection={clearSelection}
        />
      ) : tab === "pickup" ? (
        <PickupTable
          rows={pickup}
          riders={riders}
          printQsBase={printQs}
          onEdit={(o) => setEditingOrder(o)}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelect}
          onSelectAll={selectAll}
          onClearSelection={clearSelection}
        />
      ) : (
        <CancelledTable rows={cancelled} />
      )}

      {editingOrder && (
        <OrderEditor
          order={editingOrder}
          menu={activeMenu}
          open={!!editingOrder}
          onClose={() => setEditingOrder(null)}
        />
      )}
    </div>
  );
}

function KitchenStats({
  deliveryCount,
  partnerCount,
  pickupCount,
  outForDeliveryCount,
  deliveredCount,
  gross,
  collected,
  outstanding,
}: {
  deliveryCount: number;
  partnerCount: number;
  pickupCount: number;
  outForDeliveryCount: number;
  deliveredCount: number;
  gross: number;
  collected: number;
  outstanding: number;
}) {
  const totalActive = deliveryCount + partnerCount + pickupCount;
  const breakdown = [
    `${deliveryCount} delivery`,
    ...(partnerCount > 0 ? [`${partnerCount} partner`] : []),
    `${pickupCount} pickup`,
  ].join(" · ");
  return (
    <div className="rounded-2xl border border-border bg-white p-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Active orders" value={String(totalActive)} sub={breakdown} />
        <Stat
          label="Fulfilment"
          value={`${deliveredCount} / ${totalActive}`}
          sub={
            outForDeliveryCount > 0
              ? `${outForDeliveryCount} out for delivery`
              : "all queued or done"
          }
        />
        <Stat label="Gross" value={rupee(gross)} sub="excludes cancelled" />
        <Stat
          label={outstanding > 0 ? "Outstanding" : "Collected"}
          value={outstanding > 0 ? rupee(outstanding) : rupee(collected)}
          sub={
            outstanding > 0
              ? `${rupee(collected)} in so far`
              : "all reconciled"
          }
          tone={outstanding > 0 ? "warn" : "ok"}
        />
      </div>
    </div>
  );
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
    <div>
      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        {label}
      </div>
      <div className={`mt-0.5 text-lg font-bold tabular-nums ${valueCls}`}>{value}</div>
      {sub && <div className="text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

function DeliveryTable({
  rows,
  riders,
  printQsBase,
  onEdit,
  selectedIds,
  onToggleSelect,
  onSelectAll,
  onClearSelection,
}: {
  rows: OrderRow[];
  riders: RiderAvail[];
  printQsBase: string;
  onEdit: (o: OrderRow) => void;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onSelectAll: (ids: string[]) => void;
  onClearSelection: () => void;
}) {
  const allIds = rows.map((r) => r.id);
  const allSelected = rows.length > 0 && allIds.every((id) => selectedIds.has(id));
  return (
    <>
      {/* Desktop table */}
      <div className="hidden md:block">
        <LightTable minWidth={1160}>
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <Th>
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={(e) => (e.target.checked ? onSelectAll(allIds) : onClearSelection())}
                  aria-label="Select all rows"
                  className="h-4 w-4 cursor-pointer rounded border-border accent-foreground"
                />
              </Th>
              <Th>Customer</Th>
              <Th>Items</Th>
              <Th>Address</Th>
              <Th>Rider</Th>
              <Th>Order</Th>
              <Th>Payment</Th>
              <Th>Type</Th>
              <Th>Proof</Th>
              <Th align="right">Total</Th>
              <Th />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((o) => (
              <tr key={o.id} className={selectedIds.has(o.id) ? "bg-brand-green/5" : ""}>
                <Td>
                  <input
                    type="checkbox"
                    checked={selectedIds.has(o.id)}
                    onChange={() => onToggleSelect(o.id)}
                    aria-label={`Select order ${o.id.slice(0, 8)}`}
                    className="h-4 w-4 cursor-pointer rounded border-border accent-foreground"
                  />
                </Td>
                <Td>
                  <CustomerCell order={o} />
                </Td>
                <Td>
                  <ItemsSummary items={o.items} />
                </Td>
                <Td>
                  <div className="line-clamp-2 max-w-[260px] text-xs text-foreground/80">
                    {o.delivery_address ?? "—"}
                  </div>
                  {o.pincode && (
                    <div className="mt-1 inline-block rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {o.pincode}
                    </div>
                  )}
                </Td>
                <Td>
                  <RiderSelect order={o} riders={riders} />
                </Td>
                <Td>
                  <OrderStatusSelect order={o} variant="delivery" />
                </Td>
                <Td>
                  <PaymentStatusSelect order={o} />
                </Td>
                <Td>
                  <PaymentTypeChip order={o} />
                </Td>
                <Td>
                  <ScreenshotCell order={o} />
                </Td>
                <Td align="right">
                  <div className="font-semibold">{rupee(Number(o.total))}</div>
                </Td>
                <Td align="right">
                  <RowMenu order={o} printQsBase={printQsBase} onEdit={() => onEdit(o)} />
                </Td>
              </tr>
            ))}
          </tbody>
        </LightTable>
      </div>

      {/* Mobile cards */}
      <ul className="space-y-2 md:hidden">
        {rows.map((o) => (
          <OrderCard
            key={o.id}
            order={o}
            riders={riders}
            variant="delivery"
            printQsBase={printQsBase}
            onEdit={() => onEdit(o)}
            selected={selectedIds.has(o.id)}
            onToggleSelect={() => onToggleSelect(o.id)}
          />
        ))}
      </ul>
    </>
  );
}

function PickupTable({
  rows,
  riders,
  printQsBase,
  onEdit,
  selectedIds,
  onToggleSelect,
  onSelectAll,
  onClearSelection,
}: {
  rows: OrderRow[];
  riders: RiderAvail[];
  printQsBase: string;
  onEdit: (o: OrderRow) => void;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onSelectAll: (ids: string[]) => void;
  onClearSelection: () => void;
}) {
  const allIds = rows.map((r) => r.id);
  const allSelected = rows.length > 0 && allIds.every((id) => selectedIds.has(id));
  return (
    <>
      {/* Desktop table */}
      <div className="hidden md:block">
        <LightTable minWidth={960}>
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <Th>
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={(e) => (e.target.checked ? onSelectAll(allIds) : onClearSelection())}
                  aria-label="Select all rows"
                  className="h-4 w-4 cursor-pointer rounded border-border accent-foreground"
                />
              </Th>
              <Th>Customer</Th>
              <Th>Items</Th>
              <Th>Move</Th>
              <Th>Order</Th>
              <Th>Payment</Th>
              <Th>Type</Th>
              <Th>Proof</Th>
              <Th align="right">Total</Th>
              <Th />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((o) => (
              <tr key={o.id} className={selectedIds.has(o.id) ? "bg-brand-green/5" : ""}>
                <Td>
                  <input
                    type="checkbox"
                    checked={selectedIds.has(o.id)}
                    onChange={() => onToggleSelect(o.id)}
                    aria-label={`Select order ${o.id.slice(0, 8)}`}
                    className="h-4 w-4 cursor-pointer rounded border-border accent-foreground"
                  />
                </Td>
                <Td>
                  <CustomerCell order={o} />
                </Td>
                <Td>
                  <ItemsSummary items={o.items} />
                </Td>
                <Td>
                  <RiderSelect order={o} riders={riders} />
                </Td>
                <Td>
                  <OrderStatusSelect order={o} variant="pickup" />
                </Td>
                <Td>
                  <PaymentStatusSelect order={o} />
                </Td>
                <Td>
                  <PaymentTypeChip order={o} />
                </Td>
                <Td>
                  <ScreenshotCell order={o} />
                </Td>
                <Td align="right">
                  <div className="font-semibold">{rupee(Number(o.total))}</div>
                </Td>
                <Td align="right">
                  <RowMenu order={o} printQsBase={printQsBase} onEdit={() => onEdit(o)} />
                </Td>
              </tr>
            ))}
          </tbody>
        </LightTable>
      </div>

      {/* Mobile cards */}
      <ul className="space-y-2 md:hidden">
        {rows.map((o) => (
          <OrderCard
            key={o.id}
            order={o}
            riders={riders}
            variant="pickup"
            printQsBase={printQsBase}
            onEdit={() => onEdit(o)}
            selected={selectedIds.has(o.id)}
            onToggleSelect={() => onToggleSelect(o.id)}
          />
        ))}
      </ul>
    </>
  );
}

function OrderCard({
  order: o,
  riders,
  variant,
  printQsBase,
  onEdit,
  selected,
  onToggleSelect,
}: {
  order: OrderRow;
  riders: RiderAvail[];
  variant: "delivery" | "pickup";
  printQsBase: string;
  onEdit: () => void;
  selected: boolean;
  onToggleSelect: () => void;
}) {
  return (
    <li
      className={[
        "rounded-xl border bg-white p-3",
        selected ? "border-brand-green/40 bg-brand-green/5" : "border-border",
      ].join(" ")}
    >
      {/* Header row: checkbox + customer + total + row menu */}
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggleSelect}
          aria-label={`Select order ${o.id.slice(0, 8)}`}
          className="mt-1 h-4 w-4 shrink-0 cursor-pointer rounded border-border accent-foreground"
        />
        <div className="min-w-0 flex-1">
          <CustomerCell order={o} />
        </div>
        <div className="flex shrink-0 items-start gap-1">
          <div className="text-right">
            <div className="text-sm font-bold tabular-nums">{rupee(Number(o.total))}</div>
            <div className="mt-0.5">
              <PaymentTypeChip order={o} />
            </div>
          </div>
          <RowMenu order={o} printQsBase={printQsBase} onEdit={onEdit} />
        </div>
      </div>

      {/* Items summary */}
      <div className="mt-2 text-xs">
        <ItemsSummary items={o.items} />
      </div>

      {/* Address — delivery only */}
      {variant === "delivery" && (o.delivery_address || o.pincode) && (
        <div className="mt-2 text-xs text-foreground/80">
          <span className="line-clamp-2">{o.delivery_address ?? "—"}</span>
          {o.pincode && (
            <span className="mt-1 inline-block rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              {o.pincode}
            </span>
          )}
        </div>
      )}

      {/* Inline controls grid */}
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <LabeledControl label={variant === "pickup" ? "Move to" : "Rider"}>
          <RiderSelect order={o} riders={riders} />
        </LabeledControl>
        <LabeledControl label="Order">
          <OrderStatusSelect order={o} variant={variant} />
        </LabeledControl>
        <LabeledControl label="Payment">
          <PaymentStatusSelect order={o} />
        </LabeledControl>
        {o.upi_screenshot_path && (
          <LabeledControl label="Screenshot">
            <ScreenshotCell order={o} />
          </LabeledControl>
        )}
      </div>
    </li>
  );
}

function LabeledControl({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        {label}
      </span>
      {children}
    </label>
  );
}

function CancelledTable({ rows }: { rows: OrderRow[] }) {
  return (
    <>
      {/* Desktop table */}
      <div className="hidden md:block">
        <LightTable minWidth={760}>
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <Th>Customer</Th>
              <Th>Items</Th>
              <Th>Address</Th>
              <Th>Cancel reason</Th>
              <Th align="right">Total</Th>
              <Th align="right" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border text-muted-foreground">
            {rows.map((o) => (
              <tr key={o.id} className="opacity-75">
                <Td>
                  <div className="font-medium">{o.customer.name ?? "—"}</div>
                  <div className="text-xs">{o.customer.phone}</div>
                </Td>
                <Td>
                  <ItemsSummary items={o.items} />
                </Td>
                <Td>
                  <div className="line-clamp-2 max-w-[260px] text-xs">
                    {o.delivery_address ?? "—"}
                  </div>
                </Td>
                <Td>
                  <span className="text-xs italic text-rose-700">
                    {o.cancel_reason ? labelForCancelReason(o.cancel_reason) : "—"}
                  </span>
                </Td>
                <Td align="right">
                  <span className="font-medium line-through">{rupee(Number(o.total))}</span>
                </Td>
                <Td align="right">
                  <RestoreButton order={o} />
                </Td>
              </tr>
            ))}
          </tbody>
        </LightTable>
      </div>

      {/* Mobile cards */}
      <ul className="space-y-2 md:hidden">
        {rows.map((o) => (
          <li
            key={o.id}
            className="rounded-xl border border-border bg-white p-3 opacity-75"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{o.customer.name ?? "—"}</div>
                <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                  {o.customer.phone}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-sm font-medium line-through tabular-nums">
                  {rupee(Number(o.total))}
                </div>
                <div className="mt-0.5 text-[10px] italic text-rose-700">
                  {o.cancel_reason ? labelForCancelReason(o.cancel_reason) : "—"}
                </div>
              </div>
            </div>
            {o.delivery_address && (
              <div className="mt-2 line-clamp-2 text-xs text-foreground/70">
                {o.delivery_address}
              </div>
            )}
            <div className="mt-2 text-xs">
              <ItemsSummary items={o.items} />
            </div>
            <div className="mt-3 flex justify-end">
              <RestoreButton order={o} />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Un-cancel a cancelled order: send it back to the kitchen queue. */
function RestoreButton({ order }: { order: OrderRow }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function restore() {
    if (!confirm(`Restore this order for ${order.customer.name ?? "the customer"}?`)) return;
    setPending(true);
    const res = await fetch(`/api/admin/orders/${order.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ delivery_status: "queued" }),
    });
    setPending(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      alert(body.error ?? "Could not restore order. Please try again.");
      return;
    }
    router.refresh();
  }

  return (
    <button
      type="button"
      onClick={restore}
      disabled={pending}
      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
    >
      <RotateCcw className="h-3.5 w-3.5" />
      {pending ? "Restoring…" : "Restore"}
    </button>
  );
}

function BulkActionsBar({
  count,
  tab,
  riders,
  pending,
  error,
  onAssign,
  onSetDeliveryStatus,
  onSetPaymentStatus,
  onClear,
}: {
  count: number;
  tab: "delivery" | "partner" | "pickup";
  riders: RiderAvail[];
  pending: boolean;
  error: string | null;
  onAssign: (targetCol: string) => void;
  onSetDeliveryStatus: (status: DeliveryStatus) => void;
  onSetPaymentStatus: (status: PaymentStatus) => void;
  onClear: () => void;
}) {
  const baseSelect =
    "h-9 rounded-md border border-border bg-white px-2 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-brand-green/40 disabled:opacity-50";
  const deliveryOptions: { value: DeliveryStatus; label: string }[] =
    tab === "pickup"
      ? [
          { value: "queued", label: "In kitchen" },
          { value: "out", label: "Ready" },
          { value: "delivered", label: "Collected" },
        ]
      : [
          { value: "queued", label: "In kitchen" },
          { value: "out", label: "Out for delivery" },
          { value: "delivered", label: "Delivered" },
        ];
  return (
    <div className="rounded-xl border border-brand-green/30 bg-brand-green/5 px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="text-sm font-semibold">
          {count} selected
        </div>
        <div className="h-5 w-px bg-border" />

        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          Assign
          <select
            disabled={pending}
            defaultValue=""
            onChange={(e) => {
              const v = e.target.value;
              if (!v) return;
              onAssign(v);
              e.currentTarget.value = "";
            }}
            className={baseSelect}
          >
            <option value="" disabled>
              Assign / move to…
            </option>
            <optgroup label="Hand off">
              <option value={COL_PARTNER}>📦 Partner (Porter / Uber / Dunzo)</option>
              <option value={COL_PICKUP}>🏪 Pickup at store</option>
              <option value={COL_UNASSIGNED}>↩ Unassigned</option>
            </optgroup>
            <optgroup label="Our riders">
              {sortAssignableRiders(riders).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                  {r.available_today ? "" : " · off today"}
                </option>
              ))}
            </optgroup>
          </select>
        </label>

        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          Delivery
          <select
            disabled={pending}
            defaultValue=""
            onChange={(e) => {
              const v = e.target.value;
              if (!v) return;
              onSetDeliveryStatus(v as DeliveryStatus);
              e.currentTarget.value = "";
            }}
            className={baseSelect}
          >
            <option value="" disabled>
              Set status…
            </option>
            {deliveryOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          Payment
          <select
            disabled={pending}
            defaultValue=""
            onChange={(e) => {
              const v = e.target.value;
              if (!v) return;
              onSetPaymentStatus(v as PaymentStatus);
              e.currentTarget.value = "";
            }}
            className={baseSelect}
          >
            <option value="" disabled>
              Set status…
            </option>
            <option value="pending">Pending</option>
            <option value="paid">Paid</option>
            <option value="cod">COD</option>
            <option value="received">Cash received</option>
            <option value="handover">Handed over</option>
          </select>
        </label>

        <button
          type="button"
          onClick={onClear}
          disabled={pending}
          className="ml-auto text-xs font-semibold text-muted-foreground hover:text-foreground disabled:opacity-50"
        >
          Clear
        </button>
      </div>
      {error && (
        <div className="mt-2 text-xs text-danger">{error}</div>
      )}
      {pending && (
        <div className="mt-2 text-xs text-brand-green">Updating…</div>
      )}
    </div>
  );
}

function CustomerCell({ order }: { order: OrderRow }) {
  return (
    <>
      {order.order_no && (
        <div className="font-mono text-[11px] font-semibold text-brand-green">
          {order.order_no}
        </div>
      )}
      <div className="font-semibold">{order.customer.name ?? "—"}</div>
      <div className="text-xs text-muted-foreground">{order.customer.phone}</div>
      {order.source === "admin" && (
        <div className="mt-1">
          <span className="inline-block rounded bg-brand-gold/20 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-brand-gold">
            Admin
          </span>
        </div>
      )}
    </>
  );
}

function ItemsSummary({ items }: { items: OrderRow["items"] }) {
  const [expanded, setExpanded] = useState(false);
  const totalQty = items.reduce((s, it) => s + it.quantity, 0);
  const first = items[0];
  const rest = items.length - 1;
  return (
    <div className="text-xs">
      <div className="font-medium text-foreground">
        {totalQty} item{totalQty === 1 ? "" : "s"}
      </div>
      {first && !expanded && (
        <div className="mt-0.5 text-muted-foreground">
          {first.quantity}× {first.label}
          {rest > 0 && (
            <>
              {" "}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpanded(true);
                }}
                className="font-medium text-brand-green hover:underline"
              >
                + {rest} more
              </button>
            </>
          )}
        </div>
      )}
      {expanded && (
        <ul className="mt-0.5 space-y-0.5 text-muted-foreground">
          {items.map((it, i) => (
            <li key={i}>
              {it.quantity}× {it.label}
            </li>
          ))}
          <li>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setExpanded(false);
              }}
              className="font-medium text-brand-green hover:underline"
            >
              Show less
            </button>
          </li>
        </ul>
      )}
    </div>
  );
}

function OrderStatusSelect({
  order,
  variant,
}: {
  order: OrderRow;
  variant: "delivery" | "pickup";
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function change(status: DeliveryStatus) {
    setPending(true);
    const res = await fetch(`/api/admin/orders/${order.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ delivery_status: status }),
    });
    setPending(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      alert(body.error ?? "Could not update status. Please try again.");
      return;
    }
    router.refresh();
  }

  const options: { value: DeliveryStatus; label: string }[] =
    variant === "pickup"
      ? [
          { value: "queued", label: "In kitchen" },
          { value: "out", label: "Ready" },
          { value: "delivered", label: "Collected" },
        ]
      : [
          { value: "queued", label: "In kitchen" },
          { value: "out", label: "Out for delivery" },
          { value: "delivered", label: "Delivered" },
        ];

  const tone =
    order.delivery_status === "delivered"
      ? "border-emerald-300 bg-emerald-50 text-emerald-900"
      : order.delivery_status === "out"
        ? "border-amber-300 bg-amber-50 text-amber-900"
        : "border-input bg-white text-foreground";

  return (
    <select
      disabled={pending}
      value={order.delivery_status === "canceled" ? "queued" : order.delivery_status}
      onChange={(e) => change(e.target.value as DeliveryStatus)}
      className={`h-9 w-full max-w-[160px] rounded-md border px-2 text-xs font-medium ${tone}`}
      aria-label="Order status"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Workflow buckets for the 4-state Payment dropdown. The underlying
 *  payment_status enum has more values for legacy/term reasons; we collapse
 *  pending/cod/weekly/monthly into the "Pending" bucket for display. */
type PaymentBucket = "pending" | "paid" | "received" | "handover";

function paymentBucket(status: PaymentStatus): PaymentBucket {
  if (status === "paid") return "paid";
  if (status === "received") return "received";
  if (status === "handover") return "handover";
  return "pending"; // pending | cod | weekly | monthly
}

function PaymentStatusSelect({ order }: { order: OrderRow }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function change(bucket: PaymentBucket) {
    if (bucket === "paid" && order.payment_status !== "paid") {
      if (!confirm(`Mark order as paid — ₹${order.total}?`)) return;
    }
    // "Pending" preserves the customer's billing term so the existing
    // outstanding aggregators keep working.
    let next: PaymentStatus;
    if (bucket === "pending") {
      next =
        order.payment_term_snapshot === "cod"
          ? "cod"
          : order.payment_term_snapshot === "weekly"
            ? "weekly"
            : order.payment_term_snapshot === "monthly"
              ? "monthly"
              : "pending";
    } else {
      next = bucket;
    }
    setPending(true);
    const res = await fetch(`/api/admin/orders/${order.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ payment_status: next }),
    });
    setPending(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      alert(body.error ?? "Could not update payment status. Please try again.");
      return;
    }
    router.refresh();
  }

  const bucket = paymentBucket(order.payment_status);
  const tone =
    bucket === "paid" || bucket === "handover"
      ? "border-emerald-300 bg-emerald-50 text-emerald-900"
      : bucket === "received"
        ? "border-amber-300 bg-amber-50 text-amber-900"
        : "border-input bg-white text-foreground";

  return (
    <select
      disabled={pending}
      value={bucket}
      onChange={(e) => change(e.target.value as PaymentBucket)}
      className={`h-9 w-full max-w-[150px] rounded-md border px-2 text-xs font-medium ${tone}`}
      aria-label="Payment status"
    >
      <option value="pending">Pending</option>
      <option value="paid">Paid</option>
      <option value="received">Received</option>
      <option value="handover">Handed over</option>
    </select>
  );
}

function paymentTypeLabel(o: OrderRow): "UPI" | "COD" | "Weekly" | "Monthly" {
  // The actual payment_status wins — a customer can switch a prepaid order to
  // COD after placing it, in which case the billing-term snapshot still says
  // "prepaid". Only fall back to the snapshot while still pending.
  switch (o.payment_status) {
    case "paid":
      return "UPI";
    case "received":
    case "handover":
      // 'received' is not a synonym for cash. A rider marking a door UPI
      // payment lands here too, because a rider's report is a claim until a
      // manager verifies it — so read the method off the money that actually
      // came in rather than off the status.
      return o.collected_method === "upi" ? "UPI" : "COD";
    case "cod":
      return "COD";
    case "weekly":
      return "Weekly";
    case "monthly":
      return "Monthly";
    case "pending":
    default:
      switch (o.payment_term_snapshot) {
        case "cod":
          return "COD";
        case "weekly":
          return "Weekly";
        case "monthly":
          return "Monthly";
        default:
          return "UPI";
      }
  }
}

function PaymentTypeChip({ order }: { order: OrderRow }) {
  const label = paymentTypeLabel(order);
  const cls =
    label === "UPI"
      ? "bg-emerald-100 text-emerald-800"
      : label === "COD"
        ? "bg-amber-100 text-amber-800"
        : "bg-blue-100 text-blue-800";
  return (
    <span
      className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider ${cls}`}
    >
      {label}
    </span>
  );
}

function ScreenshotCell({ order }: { order: OrderRow }) {
  if (!order.upi_screenshot_path) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  return (
    <ScreenshotViewer
      orderId={order.id}
      label="View"
      className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-2 py-1 text-xs font-medium hover:bg-muted"
    />
  );
}

function RowMenu({
  order,
  printQsBase,
  onEdit,
}: {
  order: OrderRow;
  printQsBase: string;
  onEdit: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [showCancel, setShowCancel] = useState(false);
  const [coords, setCoords] = useState<{ top: number; right: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
    }
    // Any scroll/resize moves the row, so just close to avoid a stale position.
    function close() {
      setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  function toggle() {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      setCoords({ top: r.bottom + 4, right: window.innerWidth - r.right });
    }
    setOpen((o) => !o);
  }

  // Strip method/rider from the campaign-wide print URL — single-order print
  // shouldn't be filtered down further; the `id` param scopes it.
  const printUrl = `/admin/orders/print?${printQsBase ? printQsBase + "&" : ""}id=${order.id}`;

  return (
    <div className="relative inline-flex items-center gap-0.5">
      <a
        href={printUrl}
        target="_blank"
        rel="noreferrer"
        aria-label="Print this order"
        title="Print this order"
        className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <Printer className="h-4 w-4" />
      </a>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        aria-label="Row actions"
        className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {/* Rendered in a portal with fixed positioning so the table's
       *  overflow-x-auto can't clip it. */}
      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            style={{ position: "fixed", top: coords.top, right: coords.right, zIndex: 60 }}
            className="w-44 overflow-hidden rounded-lg border border-border bg-white shadow-lg"
          >
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onEdit();
              }}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
            >
              <Pencil className="h-3.5 w-3.5" /> Edit order
            </button>
            {order.delivery_status !== "delivered" && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setShowCancel(true);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-rose-700 hover:bg-rose-50"
              >
                <X className="h-3.5 w-3.5" /> Cancel order
              </button>
            )}
          </div>,
          document.body,
        )}
      {showCancel && (
        <CancelDialog order={order} onClose={() => setShowCancel(false)} />
      )}
    </div>
  );
}

function CancelDialog({ order, onClose }: { order: OrderRow; onClose: () => void }) {
  const router = useRouter();
  const [reason, setReason] = useState<CancelReason>("customer");
  const [pending, setPending] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function confirm() {
    setPending(true);
    setErr(null);
    const res = await fetch(`/api/admin/orders/${order.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ delivery_status: "canceled", cancel_reason: reason }),
    });
    setPending(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setErr(body?.error ?? "Cancel failed.");
      return;
    }
    onClose();
    router.refresh();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-sm space-y-4 rounded-xl border border-border bg-white p-5 shadow-xl">
        <div>
          <h2 className="text-base font-semibold">Cancel order</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {order.customer.name ?? "Customer"} · {rupee(Number(order.total))} ·{" "}
            {order.meal_date}
          </p>
        </div>
        <label className="block space-y-1.5">
          <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Reason
          </span>
          <select
            value={reason}
            onChange={(e) => setReason(e.target.value as CancelReason)}
            className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"
          >
            {CANCEL_REASONS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        {err && <div className="text-xs text-rose-700">{err}</div>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Keep order
          </Button>
          <Button
            onClick={confirm}
            disabled={pending}
            className="bg-rose-600 text-white hover:bg-rose-700"
          >
            {pending ? "Cancelling…" : "Cancel order"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function RiderSelect({ order, riders }: { order: OrderRow; riders: RiderAvail[] }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  async function moveTo(targetCol: string) {
    setPending(true);
    const body = assignTargetPatch(targetCol);
    // An order can't be "out for delivery" without a rider — send it back to
    // the kitchen queue when it loses its rider (pickup / partner / unassigned).
    if (body.rider_id === null && order.delivery_status === "out") {
      body.delivery_status = "queued";
    }
    const res = await fetch(`/api/admin/orders/${order.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setPending(false);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      alert(err.error ?? "Could not update delivery. Please try again.");
      return;
    }
    router.refresh();
  }
  return (
    <select
      disabled={pending}
      value={riderColumn(order)}
      onChange={(e) => moveTo(e.target.value)}
      className="h-9 w-full max-w-[180px] rounded-md border border-input bg-white px-2 text-xs"
    >
      <optgroup label="Hand off">
        <option value={COL_PARTNER}>📦 Partner (Porter / Uber / Dunzo)</option>
        <option value={COL_PICKUP}>🏪 Pickup at store</option>
        <option value={COL_UNASSIGNED}>↩ Unassigned</option>
      </optgroup>
      <optgroup label="Our riders">
        {sortAssignableRiders(riders).map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
            {order.rider_override && order.rider_id === r.id ? " ✱" : ""}
            {r.available_today ? "" : " · off today"}
          </option>
        ))}
      </optgroup>
    </select>
  );
}

function labelForCancelReason(r: CancelReason): string {
  return CANCEL_REASONS.find((x) => x.value === r)?.label ?? r;
}
