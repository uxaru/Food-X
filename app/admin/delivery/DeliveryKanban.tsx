"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { Check, Map as MapIcon, Users, Wand2 } from "lucide-react";
import { rupee } from "@/lib/format";
import { buildRiderRouteUrls } from "@/lib/maps";
import type { OrderRow } from "@/lib/db/ops";
import type { PaymentStatus } from "@/lib/db/types";
import type { Rider } from "@/lib/db/riders";
import {
  COL_PARTNER,
  COL_PICKUP,
  COL_UNASSIGNED,
  assignTargetPatch,
  riderColumn,
  sortAssignableRiders,
} from "@/lib/deliveryAssign";
import { Sheet } from "@/components/ui/BottomSheet";

type RiderAvail = Rider & { available_today: boolean };

// TODO: lift to admin settings — Google Maps geocodes this string.
const KITCHEN_ORIGIN = "Food X Kitchen, Chennai";

/**
 * Card tag. The prototype only models Cash/UPI, but the board carries real
 * payment states — so settled orders say so instead of being mislabelled
 * "COLLECT". Colours follow the spec: amber = money to collect, green = done.
 *
 * Delivery and payment are independent, and this tag must never let one hide
 * the other. It used to return a green "DELIVERED" the moment the food arrived,
 * which erased "WEEKLY BILL"/"MONTHLY BILL" from the card — so a subscription
 * order that was still entirely unpaid became visually identical to a settled
 * one, and marking a stop delivered looked like it had marked it paid.
 */
function orderTag(o: OrderRow): { text: string; color: string } {
  const s: PaymentStatus = o.payment_status;
  const money =
    s === "cod" || s === "received"
      ? { text: "COLLECT CASH", color: "#B4601C" }
      : s === "pending"
        ? { text: "COLLECT UPI", color: "#DC2626" }
        : s === "weekly"
          ? { text: "WEEKLY BILL", color: "#7A8A82" }
          : s === "monthly"
            ? { text: "MONTHLY BILL", color: "#7A8A82" }
            : { text: "PAID", color: "#DC2626" };
  if (o.delivery_status !== "delivered") return money;
  // Delivered and genuinely settled — one green tag says everything.
  if (s === "paid" || s === "handover") return { text: "DELIVERED", color: "#DC2626" };
  // Delivered but money still outstanding: the balance keeps the card's colour,
  // because that is the part still needing action.
  return { text: `DELIVERED · ${money.text}`, color: money.color };
}

export function DeliveryKanban({
  date,
  menuId,
  orders,
  riders,
}: {
  date: string;
  menuId: string;
  orders: OrderRow[];
  riders: RiderAvail[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sheet, setSheet] = useState<null | "assign" | "roster">(null);
  const [bulkPicking, setBulkPicking] = useState(false);
  // Local mirror of riders so availability toggles flip the UI instantly —
  // router.refresh() alone is unreliable in Next 14.2 and made marking look
  // like it didn't stick.
  const [list, setList] = useState<RiderAvail[]>(riders);
  useEffect(() => setList(riders), [riders]);

  // Light polling so rider mark-delivered + cash-collected flow into the board.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [router]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  // Active orders only — cancelled never appears on the board.
  const live = useMemo(
    () => orders.filter((o) => o.delivery_status !== "canceled"),
    [orders],
  );

  // Bucket orders into columns.
  const byCol = useMemo(() => {
    const map = new Map<string, OrderRow[]>();
    for (const o of live) {
      let key: string;
      if (o.delivery_method === "pickup") key = COL_PICKUP;
      else if (o.delivery_method === "home_partner") key = COL_PARTNER;
      else if (!o.rider_id) key = COL_UNASSIGNED;
      else key = o.rider_id;
      const arr = map.get(key) ?? [];
      arr.push(o);
      map.set(key, arr);
    }
    // Sort each column: pending first (by pincode), delivered at the bottom.
    for (const arr of map.values()) {
      arr.sort((a, b) => {
        if (a.delivery_status === "delivered" && b.delivery_status !== "delivered") return 1;
        if (b.delivery_status === "delivered" && a.delivery_status !== "delivered") return -1;
        return (a.pincode ?? "").localeCompare(b.pincode ?? "");
      });
    }
    return map;
  }, [live]);

  // Which rider columns to show: any rider with assigned orders, plus all available riders.
  const visibleRiderIds = useMemo(() => {
    const ids = new Set<string>();
    for (const r of list) if (r.available_today) ids.add(r.id);
    for (const id of byCol.keys()) {
      if (id !== COL_UNASSIGNED && id !== COL_PICKUP && id !== COL_PARTNER) ids.add(id);
    }
    return [...ids];
  }, [list, byCol]);

  const ridersById = useMemo(() => {
    const m = new Map<string, RiderAvail>();
    for (const r of list) m.set(r.id, r);
    return m;
  }, [list]);

  async function patchOrder(orderId: string, body: Record<string, unknown>) {
    const res = await fetch(`/api/admin/orders/${orderId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.ok;
  }

  async function moveOrders(orderIds: string[], targetCol: string) {
    setBusy(true);
    setMsg(null);
    const body = assignTargetPatch(targetCol);
    const results = await Promise.allSettled(orderIds.map((id) => patchOrder(id, body)));
    setBusy(false);
    const failed = results.filter((r) => r.status === "rejected" || (r.status === "fulfilled" && !r.value)).length;
    if (failed > 0) setMsg(`${failed} order${failed === 1 ? "" : "s"} failed to move.`);
    router.refresh();
  }

  async function onDragEnd(e: DragEndEvent) {
    const draggedId = String(e.active.id);
    const targetCol = e.over ? String(e.over.id) : null;
    if (!targetCol) return;

    // If the dragged card is part of a multi-selection, move all selected.
    // Otherwise just move the dragged card.
    const ids = selected.has(draggedId) ? [...selected] : [draggedId];

    // Skip no-op drops: if every card already lives in `targetCol`, nothing to do.
    const order = orders.find((o) => o.id === draggedId);
    if (!order) return;
    const currentCol = riderColumn(order);
    if (ids.length === 1 && currentCol === targetCol) return;

    await moveOrders(ids, targetCol);
    setSelected(new Set());
  }

  function toggleSelect(orderId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) next.delete(orderId);
      else next.add(orderId);
      return next;
    });
  }

  // Select or deselect every order in a column at once (header "select all").
  function setManySelected(orderIds: string[], select: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of orderIds) {
        if (select) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function autoAssign() {
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/admin/orders/bulk-assign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ menu_id: menuId }),
    });
    setBusy(false);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) setMsg(body.error ?? "Auto-assign failed.");
    else {
      setMsg(`Assigned/updated ${body.changed ?? 0} orders.`);
      router.refresh();
    }
  }

  async function toggleAvailable(riderId: string, available: boolean) {
    setBusy(true);
    // Optimistic: flip the rider's availability in the UI immediately.
    setList((prev) =>
      prev.map((r) => (r.id === riderId ? { ...r, available_today: available } : r)),
    );
    const res = await fetch(`/api/admin/riders/${riderId}/availability`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ menu_id: menuId, date, available }),
    });
    setBusy(false);
    if (!res.ok) {
      // Revert on failure.
      setList((prev) =>
        prev.map((r) => (r.id === riderId ? { ...r, available_today: !available } : r)),
      );
      const body = await res.json().catch(() => ({}));
      setMsg(body.error ?? "Could not update availability.");
      return;
    }
    router.refresh();
  }

  const unassigned = byCol.get(COL_UNASSIGNED) ?? [];
  const pickup = byCol.get(COL_PICKUP) ?? [];
  const partner = byCol.get(COL_PARTNER) ?? [];
  const availableCount = list.filter((r) => r.available_today).length;

  return (
    <div>
      {/* Action row */}
      <div className="flex gap-2.5 px-[18px]">
        <button
          type="button"
          onClick={autoAssign}
          disabled={busy || unassigned.length === 0}
          title={
            unassigned.length === 0
              ? "Every order already has a rider"
              : `Auto-assign ${unassigned.length} unassigned order${unassigned.length === 1 ? "" : "s"}`
          }
          className="flex h-[46px] max-w-[240px] flex-1 items-center justify-center gap-2 rounded-[14px] bg-[#141A17] text-[14px] font-bold text-white hover:bg-black disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Wand2 className="h-4 w-4" strokeWidth={2.2} />
          Auto-assign {unassigned.length}
        </button>
        <button
          type="button"
          onClick={() => setSheet("roster")}
          className="flex h-[46px] max-w-[240px] flex-1 items-center justify-center gap-2 rounded-[14px] border border-[#E3E8E5] bg-white text-[14px] font-bold text-[#141A17] hover:bg-[#F4F6F4]"
        >
          <Users className="h-4 w-4" strokeWidth={2.2} />
          {`Riders ${availableCount}/${list.length}`}
        </button>
      </div>

      {msg && (
        <div className="mx-[18px] mt-3 rounded-[14px] bg-[#FEF2F2] px-4 py-2.5 text-[13px] font-semibold text-[#DC2626]">
          {msg}
        </div>
      )}

      {/* Board */}
      {/* Explicit id: without it dnd-kit numbers its aria-describedby ids from a
          module counter that has already advanced by the time the client
          renders, so every load logged a hydration attribute mismatch. */}
      <DndContext id="delivery-board" sensors={sensors} onDragEnd={onDragEnd}>
        <div className="no-scrollbar flex items-start gap-3 overflow-x-auto px-[18px] pb-6 pt-4">
          <Column
            id={COL_UNASSIGNED}
            title="Unassigned"
            tone="amber"
            orders={unassigned}
            selected={selected}
            onToggleSelect={toggleSelect}
            onSelectMany={setManySelected}
          />
          {visibleRiderIds.map((id) => {
            const rider = ridersById.get(id);
            const colOrders = byCol.get(id) ?? [];
            return (
              <Column
                key={id}
                id={id}
                title={rider?.name ?? "Unknown"}
                subtitle={rider?.available_today ? null : "Off duty"}
                tone="default"
                orders={colOrders}
                selected={selected}
                onToggleSelect={toggleSelect}
                onSelectMany={setManySelected}
                showRouteButtons
              />
            );
          })}
          <Column
            id={COL_PICKUP}
            title="Pickup"
            tone="default"
            orders={pickup}
            selected={selected}
            onToggleSelect={toggleSelect}
            onSelectMany={setManySelected}
          />
          <Column
            id={COL_PARTNER}
            title="Partner"
            tone="default"
            orders={partner}
            selected={selected}
            onToggleSelect={toggleSelect}
            onSelectMany={setManySelected}
          />
        </div>
      </DndContext>

      {/* Selection bar */}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-6 z-30 flex justify-center px-[18px] transition-all duration-[250ms]"
        style={{
          opacity: selected.size ? 1 : 0,
          transform: selected.size ? "translateY(0)" : "translateY(20px)",
        }}
      >
        <div
          className="pointer-events-auto flex h-[60px] w-full max-w-[520px] items-center gap-3.5 rounded-[18px] bg-[#141A17] pl-5 pr-2.5 shadow-[0_10px_26px_rgba(16,32,24,0.26)]"
          style={{ pointerEvents: selected.size ? "auto" : "none" }}
        >
          <span className="flex-1 text-[15px] font-bold text-white">
            {selected.size} selected
          </span>
          <button
            type="button"
            onClick={() => setSelected(new Set())}
            className="text-[14px] font-bold text-white/70 hover:text-white"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={() => setSheet("assign")}
            className="flex h-[42px] items-center rounded-[12px] bg-white px-[18px] text-[15px] font-bold text-[#141A17]"
          >
            Assign
          </button>
        </div>
      </div>

      {/* Assign sheet */}
      <Sheet open={sheet === "assign"} onClose={() => setSheet(null)}>
        <div className="text-[20px] font-extrabold tracking-[-0.02em] text-[#141A17]">
          Assign {selected.size} {selected.size === 1 ? "order" : "orders"}
        </div>

        <div className="mt-[22px] text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">
          HAND OFF
        </div>
        <div className="mt-[11px] flex gap-2">
          {[
            { label: "Partner", target: COL_PARTNER },
            { label: "Store pickup", target: COL_PICKUP },
            { label: "Unassign", target: COL_UNASSIGNED },
          ].map((h) => (
            <button
              key={h.target}
              type="button"
              disabled={busy || bulkPicking}
              onClick={async () => {
                setBulkPicking(true);
                setSheet(null);
                await moveOrders([...selected], h.target);
                setSelected(new Set());
                setBulkPicking(false);
              }}
              className="flex-1 rounded-[14px] border border-[#E3E8E5] bg-white px-2 py-[13px] text-center text-[13px] font-bold text-[#141A17] hover:bg-[#F4F6F4] disabled:opacity-50"
            >
              {h.label}
            </button>
          ))}
        </div>

        <div className="mt-[22px] text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">
          OUR RIDERS
        </div>
        <div className="mt-[11px] flex flex-col gap-2">
          {sortAssignableRiders(list).map((r) => {
            const on = r.available_today;
            const count = (byCol.get(r.id) ?? []).length;
            return (
              <button
                key={r.id}
                type="button"
                disabled={busy || bulkPicking}
                onClick={async () => {
                  setBulkPicking(true);
                  setSheet(null);
                  await moveOrders([...selected], r.id);
                  setSelected(new Set());
                  setBulkPicking(false);
                }}
                className={`flex items-center gap-3 rounded-[14px] border border-[#E7EBE9] px-3.5 py-3 text-left disabled:opacity-50 ${
                  on ? "bg-white hover:bg-[#F4F6F4]" : "bg-[#F7F9F8]"
                }`}
              >
                <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[11px] bg-[#FEF2F2] text-[14px] font-extrabold text-[#DC2626]">
                  {r.name.trim()[0]?.toUpperCase() ?? "?"}
                </span>
                <span className="flex-1">
                  <span className="block text-[15px] font-bold text-[#141A17]">{r.name}</span>
                  <span className="mt-0.5 block text-[12px] text-[#7A8A82]">
                    {on
                      ? count === 1
                        ? "1 order today"
                        : `${count} orders today`
                      : "Off today"}
                  </span>
                </span>
                <span
                  className="text-[13px] font-extrabold tracking-[0.04em]"
                  style={{ color: on ? "#DC2626" : "#9AA8A1" }}
                >
                  Assign
                </span>
              </button>
            );
          })}
        </div>
      </Sheet>

      {/* Roster sheet */}
      <Sheet open={sheet === "roster"} onClose={() => setSheet(null)}>
        <div className="flex items-center justify-between gap-3">
          <div className="text-[20px] font-extrabold tracking-[-0.02em] text-[#141A17]">
            Riders for this menu
          </div>
          <a href="/admin/riders" className="text-[14px] font-bold text-[#DC2626] hover:underline">
            Manage roster →
          </a>
        </div>
        <div className="mt-3.5 flex flex-col">
          {list.map((r) => {
            const on = r.available_today;
            return (
              <div
                key={r.id}
                className="flex items-center gap-3 border-b border-[#EEF1EF] py-3.5"
              >
                <div className="flex-1">
                  <div className="text-[16px] font-bold text-[#141A17]">{r.name}</div>
                  <div className="mt-0.5 text-[13px] text-[#7A8A82]">{r.phone}</div>
                </div>
                {/* Label is not decorative — a bare switch was misread. */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={`Toggle ${r.name}`}
                  disabled={busy}
                  onClick={() => toggleAvailable(r.id, !on)}
                  className="flex select-none items-center gap-[9px] disabled:opacity-60"
                >
                  <span
                    className="text-[13px] font-bold"
                    style={{ color: on ? "#DC2626" : "#9AA8A1" }}
                  >
                    {on ? "Available" : "Off"}
                  </span>
                  <span
                    aria-hidden="true"
                    className="relative inline-block h-[22px] w-[38px] shrink-0 rounded-full transition-colors duration-200"
                    style={{ background: on ? "#DC2626" : "#D5DEDA" }}
                  >
                    <span
                      className="absolute left-0.5 top-0.5 inline-block h-[18px] w-[18px] rounded-full bg-white transition-transform duration-200"
                      style={{ transform: on ? "translateX(16px)" : "translateX(0)" }}
                    />
                  </span>
                </button>
              </div>
            );
          })}
          {list.length === 0 && (
            <div className="py-6 text-center text-[13px] text-[#9AA8A1]">
              No riders yet —{" "}
              <a href="/admin/riders" className="font-bold text-[#DC2626] hover:underline">
                add some
              </a>
              .
            </div>
          )}
        </div>
      </Sheet>
    </div>
  );
}

/* ---------- Column ---------- */

function Column({
  id,
  title,
  subtitle,
  tone,
  orders,
  selected,
  onToggleSelect,
  onSelectMany,
  showRouteButtons,
}: {
  id: string;
  title: string;
  subtitle?: string | null;
  tone: "default" | "amber";
  orders: OrderRow[];
  selected: Set<string>;
  onToggleSelect: (orderId: string) => void;
  onSelectMany: (orderIds: string[], select: boolean) => void;
  showRouteButtons?: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  const stops = orders.length;
  const delivered = orders.filter((o) => o.delivery_status === "delivered").length;
  const cashToCollect = orders
    .filter(
      (o) =>
        o.delivery_status !== "delivered" &&
        ["pending", "cod", "weekly", "monthly"].includes(o.payment_status),
    )
    .reduce((s, o) => s + Number(o.total), 0);

  // Build chunked Maps URLs for pending stops (rider columns only).
  const routeUrls = showRouteButtons
    ? buildRiderRouteUrls(
        orders
          .filter((o) => o.delivery_status !== "delivered" && o.delivery_address)
          .map((o) => ({ id: o.id, address: o.delivery_address })),
        KITCHEN_ORIGIN,
      )
    : [];

  const amber = tone === "amber" && stops > 0;
  const allSelected = stops > 0 && orders.every((o) => selected.has(o.id));

  return (
    <section
      ref={setNodeRef}
      className="flex w-[278px] shrink-0 flex-col overflow-hidden rounded-[18px] bg-white shadow-[0_1px_3px_rgba(16,32,24,0.07)] transition"
      style={{
        border: `1px solid ${isOver ? "#DC2626" : amber ? "#F0DCC4" : "#EEF1EF"}`,
        boxShadow: isOver ? "0 0 0 3px rgba(220,38,38,0.14)" : undefined,
      }}
    >
      <header
        className="border-b border-[#EEF1EF] px-3.5 pb-3 pt-3.5"
        style={{ background: amber ? "#FDF6EC" : "#fff" }}
      >
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="truncate text-[16px] font-extrabold tracking-[-0.01em] text-[#141A17]">
              {title}
            </h3>
            {subtitle && (
              <span className="shrink-0 rounded-full bg-[#F4F6F4] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#9AA8A1]">
                {subtitle}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {stops > 0 && (
              <button
                type="button"
                onClick={() => onSelectMany(orders.map((o) => o.id), !allSelected)}
                className="rounded-[8px] border border-[#E3E8E5] bg-white px-2 py-[3px] text-[11px] font-bold text-[#7A8A82] hover:border-[#DC2626] hover:text-[#DC2626]"
              >
                {allSelected ? "Clear" : "Select all"}
              </button>
            )}
            <span
              className="grid h-6 min-w-[24px] place-items-center rounded-full px-[7px] text-[12px] font-extrabold text-white"
              style={{ background: amber ? "#B4601C" : "#141A17" }}
            >
              {stops}
            </span>
          </div>
        </div>
        {stops > 0 && (
          <div className="mt-1 text-[13px] text-[#7A8A82]">
            {delivered}/{stops} done
            {cashToCollect > 0 && (
              <>
                {" · "}
                <span className="font-bold text-[#B4601C]">{rupee(cashToCollect)}</span> cash
              </>
            )}
          </div>
        )}
        {routeUrls.length > 0 && (
          <div className="mt-[11px] flex gap-2">
            {routeUrls.map((url, i) => (
              <a
                key={i}
                href={url}
                target="_blank"
                rel="noreferrer"
                title="Open route in Google Maps"
                className="flex h-[34px] flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-[#E3E8E5] bg-white text-[12px] font-bold text-[#141A17] hover:bg-[#F4F6F4]"
              >
                <MapIcon className="h-3.5 w-3.5" strokeWidth={2.2} />
                Trip {i + 1}
              </a>
            ))}
          </div>
        )}
      </header>
      <div className="flex min-h-[120px] flex-1 flex-col gap-2.5 p-3">
        {orders.map((o) => (
          <OrderCard
            key={o.id}
            order={o}
            selected={selected.has(o.id)}
            onToggleSelect={() => onToggleSelect(o.id)}
          />
        ))}
        {orders.length === 0 && (
          <div className="py-[18px] text-center text-[13px] text-[#9AA8A1]">No orders here</div>
        )}
      </div>
    </section>
  );
}

/* ---------- Card ---------- */

function OrderCard({
  order,
  selected,
  onToggleSelect,
}: {
  order: OrderRow;
  selected: boolean;
  onToggleSelect: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: order.id,
  });
  const tag = orderTag(order);
  const isDelivered = order.delivery_status === "delivered";

  return (
    <article
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        opacity: isDragging ? 0.4 : isDelivered ? 0.6 : 1,
        border: `1px solid ${selected ? "#DC2626" : "#E7EBE9"}`,
        background: selected ? "#FEF2F2" : "#fff",
      }}
      {...attributes}
      {...listeners}
      className="cursor-grab rounded-[14px] p-3 transition active:cursor-grabbing"
    >
      <div className="flex items-start gap-2.5">
        {/* Always visible so touch users can multi-select. */}
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect();
          }}
          aria-label={selected ? "Deselect order" : "Select order"}
          aria-pressed={selected}
          className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-[6px]"
          style={{
            border: selected ? "none" : "2px solid #D5DEDA",
            background: selected ? "#DC2626" : "#fff",
          }}
        >
          {selected && <Check className="h-3 w-3 text-white" strokeWidth={3.6} />}
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex justify-between gap-2">
            <div className="truncate font-mono text-[11px] font-extrabold tracking-[0.06em] text-[#9AA8A1]">
              {order.order_no ?? "—"}
            </div>
            <div className="shrink-0 text-[14px] font-extrabold text-[#141A17]">
              {rupee(Number(order.total))}
            </div>
          </div>
          <div className="mt-[3px] truncate text-[15px] font-bold leading-[1.25] text-[#141A17]">
            {order.customer.name ?? "—"}
          </div>
          <div className="mt-0.5 text-[12px] text-[#7A8A82]">
            {order.customer.phone}
            {order.pincode ? ` · ${order.pincode}` : ""}
          </div>
          <div className="mt-1.5 line-clamp-2 text-[12px] leading-[1.4] text-[#54655C]">
            {order.delivery_address ?? "—"}
          </div>
          <div
            className="mt-2 truncate text-[10px] font-extrabold tracking-[0.08em]"
            style={{ color: tag.color }}
          >
            {tag.text}
          </div>
        </div>
      </div>
    </article>
  );
}
