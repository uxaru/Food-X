"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Clock, Link2, Printer, Search } from "lucide-react";
import { rupee } from "@/lib/format";
import type { Stages } from "@/lib/admin/today";

export type DashItem = {
  id: string;
  name: string;
  group: string;
  ordersToday: number;
  soldOut: boolean;
  /** ISO, or null. Rendered as "Stopped 06:40 AM". */
  soldOutAt: string | null;
};

export type DashSlot = {
  menuId: string;
  name: string;
  cutoffLabel: string;
  tag: string;
};

export type DashCampaign = {
  menuId: string;
  slug: string | null;
  mealDate: string;
  mealTypeLabel: string;
  cutoffLabel: string;
  /** "open" while orders are being taken, "held" when the admin closed early,
   *  "closed" once the cutoff passed on its own. */
  state: "open" | "held" | "closed";
  closedAtLabel: string | null;
  gross: number;
  stages: Stages;
};

const STAGE_DEFS: { key: keyof Stages; name: string; note: string; color: string; warn?: boolean }[] = [
  { key: "inKitchen", name: "In the kitchen", note: "being cooked and packed", color: "#141A17" },
  { key: "pickupQueue", name: "Pickup queue", note: "packed", color: "#B4601C", warn: true },
  { key: "withPartner", name: "With a partner", note: "Porter or Dunzo, awaiting drop", color: "#E8A56A" },
  { key: "withRider", name: "With a rider", note: "assigned to our rider", color: "#0A5C39" },
  { key: "delivered", name: "Delivered", note: "handed to the customer", color: "#8FC7A6" },
];

function clock(iso: string | null): string {
  if (!iso) return "just now";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "just now";
  // en-IN renders "pm"; the spec (and every other time on the screen) is "PM".
  return d
    .toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })
    .toUpperCase();
}

export function TodayDashboard({
  slots,
  campaign,
  items,
  dateLabel,
}: {
  slots: DashSlot[];
  campaign: DashCampaign | null;
  items: DashItem[];
  dateLabel: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"all" | "on" | "out">("all");
  const [copied, setCopied] = useState(false);
  // Optimistic per-dish state: an admin tapping a toggle twice because it looked
  // unresponsive is how dishes get stopped by accident.
  const [override, setOverride] = useState<Record<string, { soldOut: boolean; at: string | null }>>({});
  const [msg, setMsg] = useState<string | null>(null);

  const view = items.map((it) =>
    it.id in override ? { ...it, soldOut: override[it.id].soldOut, soldOutAt: override[it.id].at } : it,
  );
  const stoppedCount = view.filter((i) => i.soldOut).length;
  const ordersAffected = view.filter((i) => i.soldOut).reduce((s, i) => s + i.ordersToday, 0);

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const shown = view.filter((i) => {
      if (needle && !i.name.toLowerCase().includes(needle)) return false;
      if (tab === "out" && !i.soldOut) return false;
      if (tab === "on" && i.soldOut) return false;
      return true;
    });
    const m = new Map<string, DashItem[]>();
    for (const i of shown) {
      const a = m.get(i.group) ?? [];
      a.push(i);
      m.set(i.group, a);
    }
    // Empty groups are omitted entirely.
    return [...m.entries()];
  }, [view, q, tab]);

  async function toggleDish(it: DashItem) {
    if (!campaign) return;
    const next = !it.soldOut;
    setOverride((p) => ({ ...p, [it.id]: { soldOut: next, at: next ? new Date().toISOString() : null } }));
    const res = await fetch(`/api/menus/${campaign.menuId}/items/${it.id}/sold-out`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ soldOut: next }),
    }).catch(() => null);
    if (!res || !res.ok) {
      // Revert rather than leave the switch lying about what customers can order.
      setOverride((p) => {
        const n = { ...p };
        delete n[it.id];
        return n;
      });
      setMsg(`Could not ${next ? "stop" : "restore"} ${it.name}.`);
      return;
    }
    router.refresh();
  }

  async function restoreAll() {
    if (!campaign) return;
    setBusy(true);
    const stopped = view.filter((i) => i.soldOut);
    setOverride((p) => {
      const n = { ...p };
      for (const i of stopped) n[i.id] = { soldOut: false, at: null };
      return n;
    });
    const res = await fetch(`/api/menus/${campaign.menuId}/items/restore-all`, { method: "POST" }).catch(() => null);
    setBusy(false);
    if (!res || !res.ok) {
      setOverride({});
      setMsg("Could not restore the dishes.");
      return;
    }
    router.refresh();
  }

  async function setHold(closed: boolean) {
    if (!campaign) return;
    setBusy(true);
    setConfirmClose(false);
    const res = await fetch(`/api/menus/${campaign.menuId}/cutoff`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ override: closed ? "closed" : "auto" }),
    }).catch(() => null);
    setBusy(false);
    if (!res || !res.ok) {
      setMsg(closed ? "Could not close orders." : "Could not reopen orders.");
      return;
    }
    router.refresh();
  }

  async function copyLink() {
    if (!campaign?.slug) return;
    const url = `${window.location.origin}/l/${campaign.slug}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      window.open(url, "_blank");
    }
  }

  const s = campaign?.stages;
  const total = s?.total ?? 0;
  const delivered = s?.delivered ?? 0;

  return (
    <div className="-mx-4 -my-4 min-h-screen bg-[#F4F6F4] sm:-mx-6">
      {/* Header */}
      <div className="border-b border-[#EEF1EF] bg-white px-5 pb-3.5 pt-4">
        <div className="mx-auto max-w-[440px]">
          <div className="text-[11px] font-bold tracking-[0.16em] text-[#7A8A82]">COMMAND CENTER</div>
          <div className="mt-[3px] flex items-center gap-2">
            <div className="text-[27px] font-extrabold leading-none tracking-[-0.03em] text-[#141A17]">Live</div>
            {/* The only animation on the screen — it means "this data is live". */}
            <span className="livedot h-2 w-2 rounded-full bg-[#0A5C39]" />
          </div>

          {slots.length > 0 && (
            <div className="no-scrollbar -mx-[18px] mt-3.5 flex gap-2 overflow-x-auto px-[18px]">
              {slots.map((sl) => {
                const on = sl.menuId === campaign?.menuId;
                return (
                  <a
                    key={sl.menuId}
                    href={`/admin?menu=${sl.menuId}`}
                    className="min-w-[132px] flex-1 shrink-0 rounded-[16px] border px-3.5 py-3"
                    style={{ borderColor: on ? "#141A17" : "#E3E8E5", background: on ? "#141A17" : "#fff" }}
                  >
                    <div
                      className="text-[10px] font-extrabold tracking-[0.12em]"
                      style={{ color: on ? "#8FE3B4" : "#9AA8A1" }}
                    >
                      {sl.tag}
                    </div>
                    <div
                      className="mt-0.5 text-[18px] font-extrabold tracking-[-0.02em]"
                      style={{ color: on ? "#fff" : "#141A17" }}
                    >
                      {sl.name}
                    </div>
                    <div
                      className="mt-[3px] text-[11px] font-semibold"
                      style={{ color: on ? "rgba(255,255,255,.6)" : "#7A8A82" }}
                    >
                      {sl.cutoffLabel}
                    </div>
                  </a>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {!campaign ? (
        <div className="mx-auto max-w-[440px] px-[18px] pt-6">
          <div className="rounded-[18px] bg-white px-5 py-10 text-center shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
            <div className="text-[16px] font-bold text-[#141A17]">No live campaigns</div>
            <p className="mt-1.5 text-[13px] leading-[1.45] text-[#7A8A82]">
              Publish one in{" "}
              <a href="/admin/menu" className="font-bold text-[#0A5C39] underline">
                Campaigns
              </a>{" "}
              so your customers can place orders.
            </p>
          </div>
        </div>
      ) : (
        <div className="mx-auto flex max-w-[440px] flex-col gap-3.5 px-[18px] pb-[120px] pt-4">
          {msg && (
            <div className="rounded-[14px] bg-[#FBEEE4] px-4 py-2.5 text-[13px] font-semibold text-[#8F4A12]">
              {msg}
            </div>
          )}

          {/* Status row — a status line, not a hero. */}
          <StatusRow
            campaign={campaign}
            total={total}
            busy={busy}
            onClose={() => setConfirmClose(true)}
            onReopen={() => setHold(false)}
          />

          {/* Money — the only dark surface. */}
          <div className="rounded-[22px] bg-[#0F2A1E] p-5 text-white">
            <div className="flex items-baseline justify-between gap-2.5">
              <div className="text-[11px] font-extrabold tracking-[0.16em] text-white/60">
                GROSS FOR {campaign.mealTypeLabel.toUpperCase()}
              </div>
              <div className="text-[12px] font-bold text-white/55">{dateLabel}</div>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-[19px] font-bold text-white/70">₹</span>
              <span className="text-[38px] font-extrabold leading-none tracking-[-0.035em]">
                {Math.round(campaign.gross).toLocaleString("en-IN")}
              </span>
            </div>
            <div className="mt-4 flex gap-[9px]">
              <MoneyTile label="ORDERS" value={String(total)} />
              {/* Derived — tells the admin whether a slow day is fewer orders or smaller ones. */}
              <MoneyTile label="AVG ORDER" value={`₹${total ? Math.round(campaign.gross / total).toLocaleString("en-IN") : 0}`} />
            </div>
            <div className="mt-[9px] flex gap-[9px]">
              <button
                type="button"
                onClick={copyLink}
                disabled={!campaign.slug}
                className="flex h-11 flex-1 items-center justify-center gap-2 rounded-[13px] bg-white/[0.14] text-[14px] font-bold hover:bg-white/[0.22] disabled:opacity-40"
              >
                <Link2 className="h-[15px] w-[15px]" strokeWidth={2.3} />
                {copied ? "Copied" : "Copy link"}
              </button>
              <a
                href={`/admin/orders/print?date=${campaign.mealDate}&menu=${campaign.menuId}`}
                className="flex h-11 flex-1 items-center justify-center gap-2 rounded-[13px] bg-white/[0.14] text-[14px] font-bold hover:bg-white/[0.22]"
              >
                <Printer className="h-[15px] w-[15px]" strokeWidth={2.3} />
                Print bills
              </a>
            </div>
          </div>

          {/* Fulfilment */}
          <div className="rounded-[18px] bg-white p-[18px] shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
            <div className="flex items-baseline justify-between gap-2.5">
              <div className="text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">FULFILMENT</div>
              <div className="text-[13px] font-bold text-[#0A5C39]">
                {total ? Math.round((delivered / total) * 100) : 0}% delivered
              </div>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-[31px] font-extrabold leading-none tracking-[-0.03em] text-[#141A17]">
                {delivered}
              </span>
              <span className="text-[16px] font-semibold text-[#7A8A82]">of {total} delivered</span>
            </div>
            <div className="mt-3.5 flex h-3 overflow-hidden rounded-full bg-[#EEF1EF]">
              {STAGE_DEFS.map((d) => (
                <div
                  key={d.key}
                  className="transition-[width] duration-300"
                  style={{
                    width: total ? `${((s?.[d.key] as number) / total) * 100}%` : "0%",
                    background: d.color,
                  }}
                />
              ))}
            </div>
            <div className="mt-1.5">
              {STAGE_DEFS.map((d) => {
                const n = (s?.[d.key] as number) ?? 0;
                // The pickup-queue note IS the alert — one place per fact.
                const alert = Boolean(d.warn && n);
                const note = !n
                  ? "nothing here right now"
                  : alert
                    ? `packed · oldest waiting since ${clock(s?.pickupOldest ?? null)}`
                    : d.note;
                return (
                  <div key={d.key} className="flex items-center gap-[11px] border-b border-[#EEF1EF] py-3">
                    <span className="h-[11px] w-[11px] shrink-0 rounded-[4px]" style={{ background: d.color }} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[15px] font-bold text-[#141A17]">{d.name}</div>
                      <div
                        className="mt-0.5 text-[12px]"
                        style={{ color: alert ? "#B4601C" : "#7A8A82", fontWeight: alert ? 700 : 400 }}
                      >
                        {note}
                      </div>
                    </div>
                    <div className="shrink-0 text-[17px] font-extrabold tracking-[-0.01em] text-[#141A17]">{n}</div>
                  </div>
                );
              })}
            </div>
            <div className="mt-3 text-[12px] leading-[1.45] text-[#9AA8A1]">
              Every order sits in exactly one stage, so they always add up to {total}.
            </div>
          </div>

          {/* Menu control */}
          <div className="rounded-[18px] bg-white p-[18px] shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
            <div className="flex items-baseline justify-between gap-2.5">
              <div className="text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">MENU CONTROL</div>
              <div className="text-[13px] text-[#7A8A82]">
                {stoppedCount ? `${stoppedCount} of ${items.length} stopped` : `all ${items.length} on`}
              </div>
            </div>
            <div className="mt-[7px] text-[13px] leading-[1.45] text-[#54655C]">
              Stop one dish without closing the whole campaign.
            </div>

            <div className="mt-3.5 flex h-[42px] items-center gap-2.5 rounded-[13px] border border-[#E7EBE9] bg-[#F7F9F8] px-3">
              <Search className="h-[15px] w-[15px] shrink-0 text-[#9AA8A1]" strokeWidth={2.4} />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Find a dish"
                className="min-w-0 flex-1 bg-transparent text-[14px] text-[#141A17] outline-none placeholder:text-[#9AA8A1]"
              />
            </div>

            <div className="mt-[11px] flex gap-[7px]">
              {([
                { key: "all", label: `All ${items.length}` },
                { key: "on", label: `Available ${items.length - stoppedCount}` },
                { key: "out", label: `Stopped ${stoppedCount}` },
              ] as const).map((t) => {
                const on = tab === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setTab(t.key)}
                    className="rounded-full border px-[13px] py-[9px] text-[13px] font-bold"
                    style={{
                      borderColor: on ? "#0A5C39" : "#E3E8E5",
                      background: on ? "#F2F8F4" : "#fff",
                      color: on ? "#0A5C39" : "#7A8A82",
                    }}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>

            {groups.map(([group, list]) => {
              const out = list.filter((i) => i.soldOut).length;
              return (
                <div key={group} className="mt-[18px]">
                  <div className="flex items-baseline justify-between gap-2.5 pb-1">
                    <div className="text-[11px] font-extrabold tracking-[0.14em] text-[#7A8A82]">
                      {group.toUpperCase()}
                    </div>
                    <div
                      className="text-[11px] font-bold"
                      style={{ color: out ? "#B4601C" : "#0A5C39" }}
                    >
                      {out ? `${out} stopped` : "all on"}
                    </div>
                  </div>
                  {list.map((it) => (
                    <div key={it.id} className="flex items-center gap-3 border-t border-[#EEF1EF] py-[13px]">
                      <div className="min-w-0 flex-1">
                        <div
                          className="text-[15px] font-bold leading-[1.3]"
                          style={{
                            color: it.soldOut ? "#9AA8A1" : "#141A17",
                            textDecoration: it.soldOut ? "line-through" : undefined,
                          }}
                        >
                          {it.name}
                        </div>
                        <div
                          className="mt-[3px] text-[12px]"
                          style={{ color: it.soldOut ? "#B4601C" : "#7A8A82", fontWeight: it.soldOut ? 700 : 400 }}
                        >
                          {it.soldOut
                            ? `Stopped ${clock(it.soldOutAt)} · ${it.ordersToday} ${
                                it.ordersToday === 1 ? "order already placed" : "orders already placed"
                              }`
                            : `${it.ordersToday} in today's orders`}
                        </div>
                      </div>
                      {/* On = available. */}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={!it.soldOut}
                        aria-label={`${it.soldOut ? "Restore" : "Stop"} ${it.name}`}
                        onClick={() => toggleDish(it)}
                        className="relative h-7 w-[46px] shrink-0 rounded-full transition-colors duration-200"
                        style={{ background: it.soldOut ? "#E3E8E5" : "#0A5C39" }}
                      >
                        <span
                          className="absolute left-[3px] top-[3px] h-[22px] w-[22px] rounded-full bg-white shadow-[0_1px_3px_rgba(16,32,24,0.25)] transition-transform duration-200"
                          style={{ transform: it.soldOut ? "translateX(0)" : "translateX(18px)" }}
                        />
                      </button>
                    </div>
                  ))}
                </div>
              );
            })}

            {groups.length === 0 && (
              <div className="pb-1.5 pt-[22px] text-center text-[13px] text-[#7A8A82]">
                No dish matches that name.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Amber bar — the reminder to undo. Disappears by itself at zero. */}
      {stoppedCount > 0 && (
        <div className="fixed inset-x-[18px] bottom-[22px] z-30 mx-auto flex h-[62px] max-w-[404px] items-center gap-3 rounded-[18px] bg-[#B4601C] pl-[17px] pr-3.5 shadow-[0_10px_26px_rgba(16,32,24,0.26)]">
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-extrabold tracking-[-0.01em] text-white">
              {stoppedCount} {stoppedCount === 1 ? "dish stopped" : "dishes stopped"}
            </div>
            <div className="mt-0.5 truncate text-[12px] text-white/70">
              {`${ordersAffected} ${
                ordersAffected === 1 ? "order" : "orders"
              } affected \u00b7 customers can't order these`}
            </div>
          </div>
          <button
            type="button"
            onClick={restoreAll}
            disabled={busy}
            className="flex h-10 shrink-0 items-center rounded-[12px] bg-white px-[15px] text-[14px] font-bold text-[#141A17] disabled:opacity-60"
          >
            Restore all
          </button>
        </div>
      )}

      {/* Closing early stops revenue, so it confirms. Reopening does not. */}
      {confirmClose && campaign && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-6">
          <div onClick={() => setConfirmClose(false)} className="absolute inset-0 bg-[rgba(10,20,15,0.5)]" />
          <div role="dialog" aria-modal="true" className="relative w-full max-w-[340px] rounded-[24px] bg-white px-6 pb-6 pt-7 text-center shadow-[0_16px_50px_rgba(16,32,24,0.3)]">
            <span className="mx-auto grid h-[52px] w-[52px] place-items-center rounded-full bg-[#FBEEE4]">
              <AlertTriangle className="h-6 w-6 text-[#B4601C]" strokeWidth={2.4} />
            </span>
            <div className="mt-4 text-[21px] font-extrabold leading-tight tracking-[-0.02em] text-[#141A17]">
              Stop taking orders for {campaign.mealTypeLabel}?
            </div>
            <p className="mt-2 text-[14px] leading-snug text-[#7A8A82]">
              Customers will see the campaign as closed straight away. You can reopen it any time.
            </p>
            <button
              type="button"
              onClick={() => setHold(true)}
              disabled={busy}
              className="mt-5 flex h-14 w-full items-center justify-center rounded-[16px] bg-[#141A17] text-[17px] font-bold text-white disabled:opacity-60"
            >
              {busy ? "Closing…" : "Close now"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmClose(false)}
              className="mt-1 h-12 w-full text-[16px] font-bold text-[#54655C]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function MoneyTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex-1 rounded-[14px] bg-white/[0.09] px-[13px] py-3">
      <div className="text-[10px] font-bold tracking-[0.1em] text-white/55">{label}</div>
      <div className="mt-[3px] text-[19px] font-extrabold">{value}</div>
    </div>
  );
}

function StatusRow({
  campaign,
  total,
  busy,
  onClose,
  onReopen,
}: {
  campaign: DashCampaign;
  total: number;
  busy: boolean;
  onClose: () => void;
  onReopen: () => void;
}) {
  const held = campaign.state === "held";
  const closed = campaign.state === "closed";
  return (
    <div
      className="flex items-center gap-[11px] rounded-[16px] border px-3.5 py-[13px] shadow-[0_1px_3px_rgba(16,32,24,0.07)]"
      style={{
        background: held ? "#FDF6EC" : "#fff",
        borderColor: held ? "#F0DCC4" : "#EEF1EF",
      }}
    >
      <span
        className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px]"
        style={{ background: held ? "#FBEEE4" : "#F2F8F4" }}
      >
        {held ? (
          <AlertTriangle className="h-4 w-4 text-[#B4601C]" strokeWidth={2.4} />
        ) : (
          <Clock className="h-4 w-4 text-[#0A5C39]" strokeWidth={2.4} />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div
          className="text-[15px] font-extrabold tracking-[-0.01em]"
          style={{ color: held ? "#8F4A12" : "#141A17" }}
        >
          {held ? "Orders closed early" : closed ? "Orders closed at cutoff" : "Orders are open"}
        </div>
        <div className="mt-0.5 text-[12px] text-[#7A8A82]">
          {held
            ? campaign.closedAtLabel
              ? `Closed ${campaign.closedAtLabel} · cutoff was ${campaign.cutoffLabel}`
              : `Closed early · cutoff was ${campaign.cutoffLabel}`
            : closed
              ? `Closed at ${campaign.cutoffLabel} as scheduled`
              : `Closes at ${campaign.cutoffLabel} · ${total} ${total === 1 ? "order" : "orders"} in`}
        </div>
      </div>
      {/* No CTA once the cutoff has passed on its own — reopening then is an
          override, not a normal action. */}
      {!closed && (
        <button
          type="button"
          onClick={held ? onReopen : onClose}
          disabled={busy}
          className="flex h-[38px] shrink-0 items-center rounded-[11px] px-3.5 text-[14px] font-bold text-white disabled:opacity-60"
          style={{ background: held ? "#0A5C39" : "#141A17" }}
        >
          {held ? "Reopen" : "Close now"}
        </button>
      )}
    </div>
  );
}
