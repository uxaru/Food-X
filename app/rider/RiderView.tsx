"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Banknote,
  Check,
  MapPin,
  PartyPopper,
  Phone,
  Printer,
  QrCode,
  Search,
  Settings,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { SignOutButton } from "@/components/SignOutButton";
import { rupee } from "@/lib/format";
import { buildRiderRouteUrls } from "@/lib/maps";
import type { RiderStop, RiderDayTotals } from "@/lib/db/rider";
import type { SettlementStage } from "@/lib/settlement";
import { SettlementStages } from "@/components/SettlementStages";

const KITCHEN_ORIGIN = "Food X Kitchen, Chennai";

type UpiAccount = { label: string; vpa: string };
type Props = {
  date: string;
  /** The real current date (for labelling "TODAY"), independent of the selected day. */
  today: string;
  available: boolean;
  stops: RiderStop[];
  /** Open festival-campaign orders assigned to this rider, any date. */
  festivalStops: RiderStop[];
  totals: RiderDayTotals;
  /** Collected → handed → confirmed, for this day's cash. */
  stage: SettlementStage;
  upiAccounts: UpiAccount[];
};

type Mode = "cash" | "upi" | "weekly" | "monthly" | "prepaid" | "collected" | "settled";

/** Modes where the money is already in. Everything else is still owed. */
function isSettledMode(m: Mode): boolean {
  return m === "prepaid" || m === "collected" || m === "settled";
}

/**
 * What the rider has to *do* at this stop. The three no-action outcomes are kept
 * apart on purpose: "paid" covers both money taken upfront and money collected
 * on what was originally a cod/weekly/monthly order, and calling the latter
 * PREPAID told the rider the opposite of what happened.
 *
 * Door collections — cash and UPI alike — now land on "received", which reads as
 * COLLECTED. They reach "paid" only once a manager has verified the money.
 *
 * The switch is exhaustive over PaymentStatus — adding a status without a case
 * here is a type error, not a silent fall-through into PREPAID.
 */
function stopMode(s: RiderStop): Mode {
  /**
   * A tab customer's stop is a tab stop, whatever the order row says.
   *
   * Checked BEFORE payment_status because that is the field that was lying: a
   * weekly customer whose record still reads 'prepaid' gets orders created as
   * 'pending', which landed here as "upi" and told the rider to COLLECT UPI at
   * the door. They did, the tab order came off the bill, and it read Paid with
   * nobody having settled that customer's tab.
   *
   * Money already recorded still wins — a stop the rider has been paid for must
   * not go back to reading as owing.
   */
  if (
    s.tab_term &&
    s.payment_status !== "paid" &&
    s.payment_status !== "received" &&
    s.payment_status !== "handover"
  ) {
    return s.tab_term;
  }
  switch (s.payment_status) {
    case "cod":
      return "cash";
    case "pending":
      return "upi";
    case "weekly":
      return "weekly";
    case "monthly":
      return "monthly";
    case "received":
      return "collected";
    case "handover":
      return "settled";
    case "paid":
      // Prepaid only if it was a UPI order *and* the rider didn't take the
      // money themselves — a door-UPI collection also lands on "paid".
      return s.payment_term_snapshot === "prepaid" && !s.collected_by_rider
        ? "prepaid"
        : "collected";
  }
}

const TAG: Record<Mode, { text: string; color: string }> = {
  cash: { text: "COLLECT CASH", color: "#B4601C" },
  upi: { text: "COLLECT UPI", color: "#0A5C39" },
  weekly: { text: "WEEKLY BILL", color: "#7A8A82" },
  monthly: { text: "MONTHLY BILL", color: "#7A8A82" },
  prepaid: { text: "PREPAID", color: "#0A5C39" },
  collected: { text: "COLLECTED", color: "#0A5C39" },
  settled: { text: "SETTLED", color: "#7A8A82" },
};

function settlement(s: RiderStop): string {
  switch (s.payment_status) {
    case "received":
      // 'received' covers both door methods now, so the METHOD has to come from
      // the payment row. Reading it off the status alone printed "Paid in cash"
      // over money that went straight to a Food X VPA.
      return s.collected_method === "upi"
        ? `Paid by UPI · ${rupee(Number(s.total))}`
        : `Paid in cash · ${rupee(Number(s.total))}`;
    case "handover":
      return `Paid in cash · ${rupee(Number(s.total))} · handed over`;
    case "paid":
      return `Paid by UPI · ${rupee(Number(s.total))}`;
    case "weekly":
    case "monthly":
      return "No payment · added to the tab";
    default:
      // Same reason as stopMode: a tab customer's unpaid stop goes on their bill,
      // even when the order row was created reading 'pending'.
      return s.tab_term ? "No payment · added to the tab" : "Delivered";
  }
}

export function RiderView({ date, today, available, stops, festivalStops, totals, stage, upiAccounts }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<null | "detail" | "pay" | "hand" | "festival">(null);

  const active = useMemo(
    () => stops.find((s) => s.id === activeId) ?? festivalStops.find((s) => s.id === activeId) ?? null,
    [stops, festivalStops, activeId],
  );
  const cashInHand = totals.cash_to_handover;
  const stillToCollect = totals.cash_to_collect;

  async function api(url: string, body?: object): Promise<{ ok: boolean; error?: string }> {
    const res = await fetch(url, {
      method: "POST",
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    const j = await res.json().catch(() => ({}));
    return { ok: res.ok, error: j.error };
  }

  // `busy` state lags by a render, so a second handler in the same tick would
  // still see `false`. The ref flips synchronously and actually blocks it.
  const inFlight = useRef(false);
  // Discarding this result was why the switch appeared to flip itself back: on a
  // day with no menu the write cannot land, and the refresh below restored the
  // old value with nothing said. Now the reason is shown.
  const [availError, setAvailError] = useState<string | null>(null);
  async function toggleAvailability() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setAvailError(null);
    const r = await api("/api/rider/availability", { date, available: !available });
    inFlight.current = false;
    setBusy(false);
    if (!r.ok) setAvailError(r.error ?? "Could not change availability.");
    router.refresh();
  }

  // A stop opened from the festival list returns there when closed, so a rider
  // working through the list is not dropped back on the day view after each one.
  const returnToFestival = useRef(false);
  function openStop(id: string) {
    setActiveId(id);
    setSheet("detail");
  }
  function openFestivalStop(id: string) {
    returnToFestival.current = true;
    openStop(id);
  }
  // Stable identity — Sheet's effect lists it as a dep, so a fresh closure each
  // render would re-bind the keydown listener and rewrite body.style on every render.
  const closeSheet = useCallback(() => {
    if (returnToFestival.current) {
      returnToFestival.current = false;
      setSheet("festival");
    } else setSheet(null);
  }, []);

  // Slide-to-deliver commit → mark delivered, then route to the pay sheet by mode.
  async function commitDelivered(stop: RiderStop) {
    setBusy(true);
    const r = await api(`/api/rider/orders/${stop.id}/delivered`);
    setBusy(false);
    if (!r.ok) return;
    const mode = stopMode(stop);
    router.refresh();
    if (mode === "cash" || mode === "upi") setSheet("pay");
    else closeSheet();
  }

  // Name, bill number or phone. Phones are matched on digits only so a rider can
  // type what the customer reads out ("94443 65309") and still find the stop.
  const [query, setQuery] = useState("");
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return stops;
    const digits = q.replace(/\D/g, "");
    return stops.filter(
      (s) =>
        (s.customer.name ?? "").toLowerCase().includes(q) ||
        (s.order_no ?? "").toLowerCase().includes(q) ||
        (digits.length > 0 && s.customer.phone.replace(/\D/g, "").includes(digits)),
    );
  }, [stops, query]);

  // Position within the rider's real round, fixed to the UNFILTERED list. A
  // search must not renumber the stops — the rider works the sequence, so a card
  // that reads "1" while searching has to be the same stop that read "1" before.
  const seqOf = useMemo(() => {
    const perPin = new Map<string, number>();
    const out = new Map<string, number>();
    for (const s of stops) {
      const pin = s.pincode ?? "—";
      const n = (perPin.get(pin) ?? 0) + 1;
      perPin.set(pin, n);
      out.set(s.id, n);
    }
    return out;
  }, [stops]);

  const groups = useMemo(() => {
    const map = new Map<string, RiderStop[]>();
    for (const s of matches) {
      const pin = s.pincode ?? "—";
      if (!map.has(pin)) map.set(pin, []);
      map.get(pin)!.push(s);
    }
    return [...map.entries()];
  }, [matches]);

  const pendingStops = stops.filter(
    (s) => s.delivery_status !== "delivered" && s.delivery_status !== "canceled",
  );
  const routeUrls = buildRiderRouteUrls(
    pendingStops.map((s) => ({ id: s.id, address: `${s.delivery_address}, ${s.pincode ?? ""}` })),
    KITCHEN_ORIGIN,
  );
  const done = totals.delivered;
  const total = totals.total_stops;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  return (
    <div className="min-h-screen bg-[#F4F6F4] pb-28">
      {/* Header — brand + availability toggle + sign out (the single header) */}
      <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-[#EEF1EF] bg-white px-5 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-[18px] font-extrabold leading-tight tracking-[-0.01em] text-[#141A17]">Food X</div>
          <div className="mt-0.5 text-[11px] font-bold uppercase tracking-[0.16em] text-[#0A5C39]">Rider</div>
        </div>
        {/* One button for the whole pill — the toggle is drawn with spans, never a
            nested <button>, which would be invalid HTML and break hydration. */}
        <button
          type="button"
          role="switch"
          aria-checked={available}
          aria-label="Available today"
          onClick={toggleAvailability}
          disabled={busy}
          className={`flex shrink-0 select-none items-center gap-2 rounded-full py-[6px] pl-3 pr-1.5 disabled:opacity-60 ${
            available ? "border border-[#0A5C39] bg-[#F2F8F4]" : "border border-[#E3E8E5] bg-white"
          }`}
        >
          <span className={`text-[13px] font-bold ${available ? "text-[#0A5C39]" : "text-[#7A8A82]"}`}>
            {available ? "Available" : "Off duty"}
          </span>
          <span
            aria-hidden="true"
            className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
              available ? "bg-[#0A5C39]" : "bg-[#C4CDC8]"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform duration-150 ${
                available ? "translate-x-4" : "translate-x-0.5"
              }`}
            />
          </span>
        </button>
        {festivalStops.length > 0 && (
          <button
            type="button"
            onClick={() => setSheet("festival")}
            className="flex shrink-0 items-center gap-1.5 rounded-full border border-[#F0D3BC] bg-[#FBEEE4] px-3 py-[7px] text-[13px] font-bold text-[#8A4713]"
          >
            <PartyPopper className="h-4 w-4" strokeWidth={2.2} />
            Festival
            <span className="rounded-full bg-[#8A4713] px-1.5 text-[11px] leading-[18px] text-white">
              {festivalStops.filter((s) => s.delivery_status === "delivered").length}/{festivalStops.length}
            </span>
          </button>
        )}
        <SignOutButton className="shrink-0 text-[13px] font-semibold text-[#7A8A82] hover:text-[#141A17]" />
      </div>

      {/* Day strip */}
      <DayStrip today={today} selected={date} />

      <div className="flex flex-col gap-3.5 px-[18px] pt-[18px]">
        {availError && (
          <div className="rounded-[14px] border border-[#F0D3BC] bg-[#FBEEE4] px-4 py-3 text-[14px] font-semibold text-[#8A4713]">
            {availError}
          </div>
        )}

        {/* Summary card */}
        <div className="rounded-[20px] bg-white p-5 shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
          <div className="flex items-baseline justify-between gap-3">
            <div>
              <div className="text-[12px] font-bold uppercase tracking-[0.16em] text-[#7A8A82]">Deliveries</div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-[34px] font-extrabold leading-none tracking-[-0.03em] text-[#141A17]">{done}</span>
                <span className="text-[18px] font-semibold text-[#7A8A82]">of {total} done</span>
              </div>
            </div>
            <div className="rounded-full bg-[#F2F8F4] px-3 py-[7px] text-[13px] font-bold text-[#0A5C39]">
              {totals.pending} left
            </div>
          </div>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-[#EEF1EF]">
            <div className="h-full rounded-full bg-[#0A5C39] transition-[width] duration-300" style={{ width: `${pct}%` }} />
          </div>
          <div className="mt-5 flex gap-3">
            <div className="flex-1">
              <div className="text-[13px] text-[#7A8A82]">Still to collect</div>
              <div className="mt-1 text-[22px] font-extrabold tracking-[-0.02em] text-[#141A17]">{rupee(stillToCollect)}</div>
            </div>
            <div className="w-px bg-[#EEF1EF]" />
            <div className="flex-1">
              <div className="text-[13px] text-[#7A8A82]">Cash in hand</div>
              <div className="mt-1 text-[22px] font-extrabold tracking-[-0.02em] text-[#0A5C39]">{rupee(cashInHand)}</div>
            </div>
          </div>
          {cashInHand > 0 && (
            <button
              type="button"
              onClick={() => setSheet("hand")}
              className="mt-4 flex w-full items-center gap-3 rounded-[14px] bg-[#FBEEE4] px-[15px] py-[13px] text-left"
            >
              <span className="flex-1 text-[14px] font-bold leading-tight text-[#8F4A12]">
                {rupee(cashInHand)} not handed over yet
              </span>
              <span className="text-[14px] font-extrabold text-[#8F4A12]">Hand over →</span>
            </button>
          )}
          {/* Where this day's cash has got to, so the rider can see their money
              was received and signed off without having to ask. */}
          {stage.collected && (
            <div className="mt-4 border-t border-[#EEF1EF] pt-3.5">
              <SettlementStages stage={stage} />
            </div>
          )}
        </div>

        {/* Route card */}
        {routeUrls.length > 0 && (
          <div className="rounded-[20px] bg-white p-5 shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
            <div className="flex items-center justify-between gap-3">
              <div className="text-[12px] font-bold uppercase tracking-[0.16em] text-[#7A8A82]">Route</div>
              <div className="text-[13px] text-[#7A8A82]">
                {routeUrls.length} {routeUrls.length === 1 ? "trip" : "trips"} · 9 stops max each
              </div>
            </div>
            <div className="mt-3.5 flex gap-2.5">
              {routeUrls.map((url, i) => (
                <a
                  key={i}
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className={`flex h-12 flex-1 items-center justify-center gap-2 rounded-[14px] text-[15px] font-bold ${
                    i === 0 ? "bg-[#141A17] text-white" : "border border-[#E3E8E5] bg-white text-[#141A17]"
                  }`}
                >
                  <MapPin className="h-[17px] w-[17px]" strokeWidth={2.2} />
                  Trip {i + 1}
                </a>
              ))}
            </div>
          </div>
        )}

        {/* Bills card — the whole round on paper in one run, plus the one-off
            pairing that makes it a single tap. */}
        {stops.length > 0 && (
          <div className="rounded-[20px] bg-white p-5 shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
            <div className="flex items-center justify-between gap-3">
              <div className="text-[12px] font-bold uppercase tracking-[0.16em] text-[#7A8A82]">Bills</div>
              <div className="text-[13px] text-[#7A8A82]">
                {stops.length} {stops.length === 1 ? "bill" : "bills"}
              </div>
            </div>
            <div className="mt-3.5 flex gap-2.5">
              <Link
                href={`/rider/print?date=${date}`}
                className="flex h-12 flex-1 items-center justify-center gap-2 rounded-[14px] bg-[#141A17] text-[15px] font-bold text-white"
              >
                <Printer className="h-[17px] w-[17px]" strokeWidth={2.2} />
                Print all
              </Link>
              <Link
                href="/rider/settings/printer"
                aria-label="Printer settings"
                className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] border border-[#E3E8E5] bg-white text-[#141A17]"
              >
                <Settings className="h-[17px] w-[17px]" strokeWidth={2.2} />
              </Link>
            </div>
          </div>
        )}

        {/* Find a stop without scrolling the whole round. */}
        {stops.length > 0 && (
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-[#9AA8A1]"
              strokeWidth={2.2}
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              type="search"
              inputMode="search"
              enterKeyHint="search"
              aria-label="Search stops by name, bill number or phone"
              placeholder="Name, bill no or phone"
              className="h-[52px] w-full rounded-[16px] border border-[#E7EBE9] bg-white pl-[46px] pr-11 text-[15px] text-[#141A17] outline-none placeholder:text-[#9AA8A1] focus:border-[#0A5C39] [&::-webkit-search-cancel-button]:appearance-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-[#7A8A82]"
              >
                <X className="h-[18px] w-[18px]" strokeWidth={2.4} />
              </button>
            )}
          </div>
        )}

        {/* Stop groups */}
        {stops.length === 0 && (
          <div className="rounded-[18px] bg-white px-5 py-10 text-center text-[15px] text-[#7A8A82] shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
            No stops assigned for this day.
          </div>
        )}
        {stops.length > 0 && matches.length === 0 && (
          <div className="rounded-[18px] bg-white px-5 py-10 text-center text-[15px] text-[#7A8A82] shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
            No stop matches “{query.trim()}”.
          </div>
        )}
        {groups.map(([pin, rows]) => (
          <div key={pin} className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between px-1 pt-1.5">
              <div className="text-[14px] font-extrabold tracking-[0.04em] text-[#141A17]">PIN {pin}</div>
              <div className="text-[13px] text-[#7A8A82]">
                {rows.length} {rows.length === 1 ? "stop" : "stops"}
              </div>
            </div>
            {rows.map((s) => (
              <StopCard key={s.id} stop={s} seq={seqOf.get(s.id) ?? 1} onOpen={() => openStop(s.id)} />
            ))}
          </div>
        ))}

        <div className="h-24" />
      </div>

      {/* Floating handover / close bar */}
      <div className="fixed inset-x-[18px] bottom-6 z-20 mx-auto max-w-[calc(28rem-36px)]">
        <button
          type="button"
          onClick={() => cashInHand > 0 && setSheet("hand")}
          className={`flex h-[68px] w-full items-center gap-3 rounded-[18px] px-4 shadow-[0_10px_26px_rgba(16,32,24,0.26)] ${
            cashInHand > 0 ? "bg-[#B4601C]" : "bg-[#141A17]"
          }`}
        >
          <span className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-[12px] bg-white/[0.18]">
            <Banknote className="h-[19px] w-[19px] text-white" strokeWidth={2.2} />
          </span>
          <span className="flex-1 text-left">
            <span className="block text-[17px] font-extrabold tracking-[-0.01em] text-white">
              {cashInHand > 0 ? `Hand over ${rupee(cashInHand)}` : "Close the day"}
            </span>
            <span className="mt-0.5 block text-[13px] text-white/75">
              {cashInHand > 0 ? "Tap to mark the cash given to admin" : "All cash handed over"}
            </span>
          </span>
          {cashInHand > 0 && (
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/[0.16]">
              <ArrowRight className="h-[17px] w-[17px] text-white" strokeWidth={2.6} />
            </span>
          )}
        </button>
      </div>

      {/* Sheets */}
      <Sheet open={sheet === "festival"} onClose={closeSheet}>
        <FestivalSheet stops={festivalStops} onOpen={openFestivalStop} />
      </Sheet>
      <Sheet open={sheet === "detail"} onClose={closeSheet}>
        {active && <DetailSheet stop={active} busy={busy} onDeliver={() => commitDelivered(active)} onClose={closeSheet} />}
      </Sheet>
      <Sheet open={sheet === "pay"} onClose={closeSheet}>
        {active && (
          <PaySheet
            stop={active}
            upiAccounts={upiAccounts}
            onDone={() => {
              closeSheet();
              router.refresh();
            }}
          />
        )}
      </Sheet>
      <Sheet open={sheet === "hand"} onClose={closeSheet}>
        <HandoverSheet
          cashInHand={cashInHand}
          onDone={() => {
            closeSheet();
            router.refresh();
          }}
        />
      </Sheet>
    </div>
  );
}

// ── Festival list ───────────────────────────────────────────────────────────
// Every festival order assigned to this rider, whatever the date, grouped by
// campaign then PIN, as the same stop cards as the day view. Tapping an order
// uses the normal delivery flow.
function FestivalSheet({ stops, onOpen }: { stops: RiderStop[]; onOpen: (id: string) => void }) {
  // Select mode turns a tap on a card into a tick instead of opening it, so a
  // rider can print just the bills they choose.
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  function toggle(id: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function stopSelecting() {
    setSelecting(false);
    setPicked(new Set());
  }
  const printHref =
    picked.size > 0
      ? `/rider/print?festival=1&ids=${[...picked].join(",")}`
      : "/rider/print?festival=1";
  const campaigns = useMemo(() => {
    const map = new Map<string, RiderStop[]>();
    for (const s of stops) {
      if (!map.has(s.menu_id)) map.set(s.menu_id, []);
      map.get(s.menu_id)!.push(s);
    }
    return [...map.values()].map((list) => {
      const byPin = new Map<string, RiderStop[]>();
      const seq = new Map<string, number>();
      for (const s of list) {
        const pin = s.pincode ?? "—";
        if (!byPin.has(pin)) byPin.set(pin, []);
        byPin.get(pin)!.push(s);
        seq.set(s.id, byPin.get(pin)!.length);
      }
      return {
        id: list[0].menu_id,
        title: list[0].menu_title ?? "Festival",
        date: list[0].meal_date,
        done: list.filter((s) => s.delivery_status === "delivered").length,
        total: list.length,
        pins: [...byPin.entries()],
        seq,
      };
    });
  }, [stops]);

  return (
    <div>
      <div className="text-[20px] font-extrabold tracking-[-0.01em] text-[#141A17]">Festival deliveries</div>
      <div className="mt-0.5 flex items-center justify-between gap-3">
        <span className="text-[13px] text-[#7A8A82]">All dates</span>
        {stops.length > 0 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
              className="rounded-full border border-[#E3E8E5] px-3 py-1.5 text-[13px] font-bold text-[#141A17]"
            >
              {selecting ? "Cancel" : "Select"}
            </button>
            {!selecting && (
              <Link
                href="/rider/print?festival=1"
                className="flex items-center gap-1.5 rounded-full border border-[#E3E8E5] px-3 py-1.5 text-[13px] font-bold text-[#141A17]"
              >
                <Printer className="h-4 w-4" strokeWidth={2.2} />
                Print all
              </Link>
            )}
          </div>
        )}
      </div>
      {campaigns.length === 0 && <div className="mt-6 text-[14px] text-[#7A8A82]">Nothing to deliver.</div>}
      {campaigns.map((c) => (
        <div key={c.id} className="mt-4">
          <div className="text-[12px] font-bold uppercase tracking-[0.16em] text-[#7A8A82]">
            {c.title} · {c.date}
          </div>
          <div className="mt-0.5 text-[13px] text-[#7A8A82]">
            {c.done}/{c.total} done
          </div>
          {c.pins.map(([pin, rows]) => (
            <div key={pin} className="mt-3 flex flex-col gap-2.5">
              <div className="flex items-center justify-between px-1">
                <div className="text-[14px] font-extrabold tracking-[0.04em] text-[#141A17]">PIN {pin}</div>
                <div className="text-[13px] text-[#7A8A82]">
                  {rows.length} {rows.length === 1 ? "stop" : "stops"}
                </div>
              </div>
              {rows.map((s) => (
                <div
                  key={s.id}
                  className={`rounded-[20px] ${selecting && picked.has(s.id) ? "ring-2 ring-[#0A5C39]" : ""}`}
                >
                  <StopCard
                    stop={s}
                    seq={c.seq.get(s.id) ?? 1}
                    onOpen={() => (selecting ? toggle(s.id) : onOpen(s.id))}
                  />
                </div>
              ))}
            </div>
          ))}
        </div>
      ))}
      {selecting && (
        <div className="sticky bottom-0 -mx-5 mt-4 flex items-center gap-2 border-t border-[#EEF1EF] bg-white px-5 py-3">
          <button
            type="button"
            onClick={() => setPicked(new Set(stops.map((s) => s.id)))}
            className="rounded-full border border-[#E3E8E5] px-3 py-2 text-[13px] font-bold text-[#141A17]"
          >
            Select all
          </button>
          {picked.size > 0 ? (
            <Link
              href={printHref}
              className="flex flex-1 items-center justify-center gap-2 rounded-full bg-[#141A17] px-4 py-2.5 text-[14px] font-bold text-white"
            >
              <Printer className="h-4 w-4" strokeWidth={2.2} />
              Print {picked.size} selected
            </Link>
          ) : (
            <span className="flex-1 text-center text-[13px] font-semibold text-[#7A8A82]">Tap orders to select</span>
          )}
        </div>
      )}
    </div>
  );
}

// ── Day strip ───────────────────────────────────────────────────────────────
// Anchored on the REAL today. A rider needs to look back over past rounds, but
// never past tomorrow — days beyond that have no stops assigned yet, so showing
// them just invites taps that land on an empty screen.
const DAYS_BACK = 30;
const DAYS_FORWARD = 1;

// "TODAY" labels the actual current day; the dark pill highlights whichever day
// is selected. The strip scrolls itself so the selected day is always in view —
// with a month of history behind it, today sits well off the right edge.
function DayStrip({ today, selected }: { today: string; selected: string }) {
  const router = useRouter();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const dow = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  const days = useMemo(() => {
    const [y, m, d] = today.split("-").map(Number);
    const base = new Date(Date.UTC(y, m - 1, d));
    const out: { iso: string; dow: string; num: string; isToday: boolean }[] = [];
    for (let i = -DAYS_BACK; i <= DAYS_FORWARD; i++) {
      const dt = new Date(base.getTime() + i * 86400000);
      out.push({
        iso: dt.toISOString().slice(0, 10),
        dow: dow[dt.getUTCDay()],
        num: String(dt.getUTCDate()),
        isToday: i === 0,
      });
    }
    return out;
  }, [today]);

  // Centre the selected chip. scrollLeft rather than scrollIntoView, which would
  // also scroll the page vertically.
  useEffect(() => {
    const box = scrollerRef.current;
    const chip = selectedRef.current;
    if (!box || !chip) return;
    const delta =
      chip.getBoundingClientRect().left -
      box.getBoundingClientRect().left -
      (box.clientWidth - chip.offsetWidth) / 2;
    box.scrollLeft += delta;
  }, [selected, days]);

  return (
    <div className="border-b border-[#EEF1EF] bg-white py-4">
      <div
        ref={scrollerRef}
        className="flex gap-2.5 overflow-x-auto px-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {days.map((d) => {
          const on = d.iso === selected;
          return (
            <button
              key={d.iso}
              ref={on ? selectedRef : undefined}
              type="button"
              onClick={() => router.replace(`/rider?date=${d.iso}`)}
              className={`w-[60px] shrink-0 rounded-[16px] pb-3.5 pt-3 text-center ${
                on ? "border border-[#141A17] bg-[#141A17]" : "border border-[#EEF1EF] bg-white"
              }`}
            >
              <div className={`text-[10px] font-extrabold tracking-[0.1em] ${on ? "text-white/75" : d.isToday ? "text-[#0A5C39]" : "text-[#9AA8A1]"}`}>
                {d.isToday ? "TODAY" : d.dow}
              </div>
              <div className={`mt-1.5 text-[21px] font-extrabold tracking-[-0.02em] ${on ? "text-white" : "text-[#141A17]"}`}>
                {d.num}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Stop card ───────────────────────────────────────────────────────────────
function StopCard({ stop, seq, onOpen }: { stop: RiderStop; seq: number; onOpen: () => void }) {
  const isDone = stop.delivery_status === "delivered";
  const canceled = stop.delivery_status === "canceled";
  const mode = stopMode(stop);
  const tag = TAG[mode];
  // Delivery and payment are independent, and the card must never let one hide
  // the other. A flat green "DONE" the moment the food arrived erased
  // "WEEKLY BILL"/"MONTHLY BILL", so a subscription stop that was still
  // entirely unpaid looked identical to a settled one — and a round of monthly
  // deliveries read as a round of collections. Same fix as the admin board's
  // orderTag() in app/admin/delivery/DeliveryKanban.tsx.
  const settled = isSettledMode(mode);
  const statusText = canceled
    ? "CANCELLED"
    : !isDone
      ? tag.text
      : settled
        ? "DONE"
        : `DONE · ${tag.text}`;
  // Outstanding money keeps its own colour whether or not the food arrived —
  // that is the part still needing action.
  const statusColor = canceled ? "#7A8A82" : isDone && settled ? "#0A5C39" : tag.color;
  // Only fade a stop that needs nothing further. A delivered order with an
  // outstanding tab still matters, so it stays at full contrast.
  const faded = canceled || (isDone && settled);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full rounded-[18px] bg-white p-4 text-left shadow-[0_1px_3px_rgba(16,32,24,0.07)]"
      style={{ opacity: faded ? 0.55 : 1 }}
    >
      <div className="flex items-center gap-3">
        <span
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[14px] font-extrabold"
          style={{ background: isDone ? "#0A5C39" : "#F2F8F4", color: isDone ? "#fff" : "#0A5C39" }}
        >
          {isDone ? "✓" : seq}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <div className="truncate text-[17px] font-bold leading-tight text-[#141A17]">{stop.customer.name ?? "—"}</div>
            {/* Bill number, so the rider can match the card to the printed bill
                in hand without opening the stop. Monospace keeps a column of
                them scannable; older orders have none and simply omit it. */}
            {stop.order_no && (
              <span className="shrink-0 font-mono text-[12px] font-bold text-[#9AA8A1]">
                {stop.order_no}
              </span>
            )}
          </div>
          <div className="mt-[3px] flex items-center gap-1.5 truncate text-[13px] text-[#7A8A82]">
            <HandoffTag stop={stop} />
            <span className="truncate">
              {stop.delivery_method === "pickup" ? "Customer collects" : stop.delivery_address}
            </span>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div
            className="text-[17px] font-extrabold tracking-[-0.01em]"
            style={{ color: isDone && settled ? "#7A8A82" : "#141A17" }}
          >
            {Number(stop.total) > 0 ? rupee(Number(stop.total)) : "—"}
          </div>
          <div
            className="mt-1 text-[11px] font-extrabold tracking-[0.08em]"
            style={{ color: statusColor }}
          >
            {statusText}
          </div>
        </div>
      </div>
    </button>
  );
}

// ── Bottom sheet primitive ──────────────────────────────────────────────────
function Sheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);
  return (
    <>
      <div
        onClick={onClose}
        className={`fixed inset-0 z-30 bg-[rgba(10,20,15,0.45)] transition-opacity duration-300 ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />
      <div
        className="fixed inset-x-0 bottom-0 z-40 mx-auto max-h-[94%] max-w-md overflow-y-auto rounded-t-[26px] bg-white px-5 pb-7 pt-3.5 shadow-[0_-8px_40px_rgba(16,32,24,0.18)] transition-transform duration-300 [transition-timing-function:cubic-bezier(.2,.9,.3,1)]"
        style={{ transform: open ? "translateY(0)" : "translateY(104%)" }}
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-[#DDE4E0]" />
        {children}
      </div>
    </>
  );
}

// ── Confirm dialog ──────────────────────────────────────────────────────────
// Centred over the pay sheet (which is z-40), so this sits above it. Marking an
// order paid with no proof photo is not undoable by the rider, hence the stop.
function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  busy: boolean;
  /**
   * Why the last confirm failed. This dialog covers the whole screen, so a
   * caller that renders its error behind the overlay shows the rider nothing:
   * they tap, it says "Saving…", and then the button simply comes back. The
   * refusal has to be readable without dismissing the dialog first.
   */
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onCancel]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-6">
      <div onClick={onCancel} className="absolute inset-0 bg-[rgba(10,20,15,0.5)]" />
      <div
        role="dialog"
        aria-modal="true"
        className="relative w-full max-w-[340px] rounded-[24px] bg-white px-6 pb-6 pt-7 text-center shadow-[0_16px_50px_rgba(16,32,24,0.3)]"
      >
        <span className="mx-auto grid h-[52px] w-[52px] place-items-center rounded-full bg-[#F2F8F4]">
          <Check className="h-6 w-6 text-[#0A5C39]" strokeWidth={3} />
        </span>
        <div className="mt-4 text-[21px] font-extrabold leading-tight tracking-[-0.02em] text-[#141A17]">
          {title}
        </div>
        <p className="mt-2 text-[14px] leading-snug text-[#7A8A82]">{body}</p>
        {error && (
          <p className="mt-3 rounded-[12px] bg-[#FDF3EA] px-3.5 py-2.5 text-[13px] font-semibold leading-snug text-[#B4601C]">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className="mt-5 flex h-14 w-full items-center justify-center rounded-[16px] bg-[#141A17] text-[17px] font-bold text-white disabled:opacity-60"
        >
          {busy ? "Saving…" : error ? "Try again" : confirmLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="mt-1 h-12 w-full text-[16px] font-bold text-[#54655C]"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

// ── Detail sheet + slide-to-deliver ─────────────────────────────────────────
function DetailSheet({
  stop,
  busy,
  onDeliver,
  onClose,
}: {
  stop: RiderStop;
  busy: boolean;
  onDeliver: () => void;
  onClose: () => void;
}) {
  const isDone = stop.delivery_status === "delivered";
  const mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    `${stop.delivery_address}, Chennai ${stop.pincode ?? ""}`,
  )}`;
  return (
    <div>
      <div className="flex items-start gap-2.5">
        <div className="flex-1">
          <div className="text-[23px] font-extrabold leading-tight tracking-[-0.02em] text-[#141A17]">
            {stop.customer.name ?? "—"}
          </div>
          <div className="mt-1.5 text-[14px] leading-[1.5] text-[#7A8A82]">
            <HandoffTag stop={stop} />{" "}
            {stop.delivery_method === "pickup"
              ? "Customer collects from the kitchen"
              : stop.delivery_address}
          </div>
        </div>
        {/* A pickup has no address to drive to. */}
        {stop.delivery_method !== "pickup" && (
          <a href={mapsUrl} target="_blank" rel="noreferrer" className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-full bg-[#F2F8F4]">
            <MapPin className="h-[21px] w-[21px] text-[#0A5C39]" strokeWidth={2.1} />
          </a>
        )}
        <a href={`tel:${stop.customer.phone}`} className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-full bg-[#0A5C39]">
          <Phone className="h-5 w-5 text-white" strokeWidth={2.2} />
        </a>
      </div>

      {stop.delivery_note && (
        <div className="mt-3 rounded-[14px] bg-[#FBEEE4] px-4 py-3 text-[14px] leading-snug text-[#8F4A12]">
          <span className="font-bold">Note:</span> {stop.delivery_note}
        </div>
      )}

      <div className="mt-[18px] flex flex-col gap-3 rounded-[16px] bg-[#F7F9F8] px-[18px] py-4">
        <div className="text-[12px] font-bold uppercase tracking-[0.16em] text-[#7A8A82]">Items</div>
        {stop.items.map((it, i) => (
          <div key={i} className="flex items-baseline gap-3">
            <div className="min-w-[26px] shrink-0 text-[16px] font-extrabold text-[#0A5C39]">{it.quantity}×</div>
            <div className="flex-1 text-[16px] leading-snug text-[#141A17]">{it.label}</div>
          </div>
        ))}
        <div className="h-px bg-[#E7EBE9]" />
        <div className="flex justify-between text-[16px] font-bold text-[#141A17]">
          <span>Order value</span>
          <span>{rupee(Number(stop.total))}</span>
        </div>
      </div>

      {isDone ? (
        <div className="mt-[18px] rounded-[16px] bg-[#F2F8F4] px-[18px] py-4">
          <div className="flex items-center gap-3">
            <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full bg-[#0A5C39]">
              <Check className="h-[18px] w-[18px] text-white" strokeWidth={3.2} />
            </span>
            <div>
              <div className="text-[16px] font-bold text-[#0A5C39]">Delivered</div>
              <div className="mt-0.5 text-[13px] text-[#54655C]">{settlement(stop)}</div>
            </div>
          </div>
        </div>
      ) : (
        <SlideToDeliver busy={busy} onCommit={onDeliver} />
      )}

      <button type="button" onClick={onClose} className="mt-4 h-11 w-full text-center text-[14px] font-bold text-[#7A8A82]">
        Close
      </button>
    </div>
  );
}

function SlideToDeliver({ busy, onCommit }: { busy: boolean; onCommit: () => void }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [x, setX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const maxRef = useRef(0);
  const startRef = useRef(0);

  function onDown(e: React.PointerEvent) {
    const track = trackRef.current;
    if (!track || busy) return;
    maxRef.current = track.offsetWidth - 62;
    startRef.current = e.clientX - x;
    setDragging(true);
    const move = (ev: PointerEvent) => {
      setX(Math.max(0, Math.min(maxRef.current, ev.clientX - startRef.current)));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDragging(false);
      setX((cur) => {
        if (cur > maxRef.current * 0.68) {
          setTimeout(onCommit, 200);
          return maxRef.current;
        }
        return 0;
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  const past = maxRef.current > 0 && x > maxRef.current * 0.5;
  const committed = maxRef.current > 0 && x > maxRef.current * 0.68;
  return (
    <div className="mt-[18px]">
      <div ref={trackRef} className="relative h-[62px] select-none overflow-hidden rounded-[18px] bg-[#F0F3F1] [touch-action:none]">
        <div
          className="absolute inset-y-0 left-0 rounded-[18px] bg-[#141A17]"
          style={{ width: x + 62, transition: dragging ? "none" : "width .25s ease" }}
        />
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[16px] font-bold" style={{ color: past ? "#fff" : "#54655C" }}>
          {committed ? "Delivered" : "Slide to mark delivered"}
        </div>
        <div
          onPointerDown={onDown}
          className="absolute left-1 top-1 grid h-[54px] w-[54px] cursor-grab place-items-center rounded-[14px] bg-[#0A5C39] [touch-action:none]"
          style={{ transform: `translateX(${x}px)`, transition: dragging ? "none" : "transform .25s ease" }}
        >
          <ArrowRight className="h-[22px] w-[22px] text-white" strokeWidth={2.6} />
        </div>
      </div>
      <div className="mt-3 text-center text-[13px] text-[#7A8A82]">Slide across to mark this stop delivered.</div>
    </div>
  );
}

// ── Keypad ──────────────────────────────────────────────────────────────────
function Keypad({ onPress }: { onPress: (k: string) => void }) {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "del"];
  return (
    <div className="mt-3.5 grid grid-cols-3 gap-2">
      {keys.map((k) => (
        <button
          key={k}
          type="button"
          onClick={() => onPress(k)}
          className={`grid h-12 place-items-center rounded-[14px] text-[20px] font-bold text-[#141A17] ${
            k === "del" ? "bg-transparent" : "bg-[#F7F9F8]"
          }`}
        >
          {k === "del" ? "⌫" : k}
        </button>
      ))}
    </div>
  );
}
function pressDigits(cur: string, k: string, max: number): string {
  if (k === "del") return cur.slice(0, -1);
  if (k === "00") return (cur ? cur + "00" : "0").slice(0, max);
  return (cur + k).replace(/^0+(?=\d)/, "").slice(0, max);
}

// ── Pay sheet (cash / upi) ──────────────────────────────────────────────────
function PaySheet({ stop, upiAccounts, onDone }: { stop: RiderStop; upiAccounts: UpiAccount[]; onDone: () => void }) {
  const amount = Number(stop.total);
  // Always opens on UPI, even for a COD stop — the rider offers the QR first and
  // only falls back to the Cash tab if the customer hasn't got a UPI app.
  const [tab, setTab] = useState<"upi" | "cash">("upi");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function post(url: string, body?: object) {
    setBusy(true);
    setError(null);
    const res = await fetch(url, {
      method: "POST",
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(j.error ?? "Something went wrong.");
      return;
    }
    onDone();
  }

  return (
    <div>
      <div className="flex justify-center">
        <div className="inline-flex items-center gap-2 rounded-full bg-[#F2F8F4] px-3.5 py-[7px] text-[13px] font-bold text-[#0A5C39]">
          <Check className="h-3.5 w-3.5" strokeWidth={3.4} /> Delivered to {stop.customer.name ?? "customer"}
        </div>
      </div>
      <div className="mt-4 text-center">
        <div className="text-[13px] text-[#7A8A82]">Collect</div>
        <div className="mt-0.5 text-[40px] font-extrabold tracking-[-0.03em] text-[#141A17]">{rupee(amount)}</div>
      </div>

      <div className="mt-[18px] flex gap-1.5 rounded-[14px] bg-[#F0F3F1] p-[5px]">
        {(["upi", "cash"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`flex-1 rounded-[11px] py-[11px] text-[15px] font-bold uppercase ${
              tab === t ? "bg-white text-[#141A17] shadow-[0_1px_3px_rgba(16,32,24,0.1)]" : "text-[#7A8A82]"
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {error && <p className="mt-3 text-[13px] text-[#B4601C]">{error}</p>}

      {tab === "upi" ? (
        <UpiPane
          amount={amount}
          accounts={upiAccounts}
          customerName={stop.customer.name ?? "the customer"}
          busy={busy}
          error={error}
          onConfirm={() => post(`/api/rider/orders/${stop.id}/upi-paid`)}
        />
      ) : (
        <CashPane amount={amount} busy={busy} onConfirm={() => post(`/api/rider/orders/${stop.id}/collected`, { amount })} />
      )}
    </div>
  );
}

function UpiPane({
  amount,
  accounts,
  customerName,
  busy,
  error,
  onConfirm,
}: {
  amount: number;
  accounts: UpiAccount[];
  customerName: string;
  busy: boolean;
  /** Surfaced inside the confirm dialog, which otherwise hides it. */
  error: string | null;
  onConfirm: () => void;
}) {
  const [idx, setIdx] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const acct = accounts[idx];
  // `am` is what makes the customer's app pre-fill the amount — the QR is built
  // from this exact string, so scanning and tapping both land on ₹{amount}.
  const upiLink = acct
    ? `upi://pay?pa=${encodeURIComponent(acct.vpa)}&pn=${encodeURIComponent("Food X")}&am=${amount}&cu=INR`
    : "";
  return (
    <div>
      {accounts.length > 0 && (
        <div className="mt-4 flex gap-2">
          {accounts.map((a, i) => (
            <button
              key={a.vpa}
              type="button"
              onClick={() => setIdx(i)}
              className={`flex-1 rounded-[12px] border px-1.5 py-2.5 text-[13px] font-bold ${
                i === idx ? "border-[#0A5C39] bg-[#F2F8F4] text-[#0A5C39]" : "border-[#E3E8E5] bg-white text-[#7A8A82]"
              }`}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}
      <div className="mt-3.5 flex flex-col items-center gap-3 rounded-[18px] border border-[#E3E8E5] p-[18px]">
        {upiLink ? (
          <a href={upiLink} className="grid h-[170px] w-[170px] place-items-center rounded-[14px] border border-[#E3E8E5] bg-white p-2">
            <QRCodeSVG value={upiLink} size={150} level="M" marginSize={0} />
          </a>
        ) : (
          <div className="grid h-[170px] w-[170px] place-items-center rounded-[14px] border border-dashed border-[#D5DEDA] bg-[#F7F9F8]">
            <QrCode className="h-9 w-9 text-[#9AA8A1]" strokeWidth={1.6} />
          </div>
        )}
        <div className="text-center text-[14px] leading-snug text-[#54655C]">
          {acct ? (
            <>
              Scan to pay <span className="font-bold text-[#141A17]">{rupee(amount)}</span> — the amount fills in
              automatically.
              <br />
              <span className="font-bold text-[#141A17]">{acct.vpa}</span>
            </>
          ) : (
            <span className="font-bold text-[#141A17]">No UPI account configured</span>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={() => setConfirming(true)}
        disabled={busy || !acct}
        className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-[16px] bg-[#141A17] text-[17px] font-bold text-white disabled:opacity-60"
      >
        <Check className="h-[19px] w-[19px]" strokeWidth={3} />
        Already paid in the app
      </button>
      <p className="mt-2.5 text-center text-[12px] text-[#7A8A82]">Money goes to Food X, not your cash bag.</p>
      <ConfirmDialog
        open={confirming}
        title="Mark as paid in the app?"
        body={`${rupee(amount)} will be recorded for ${customerName} with no payment photo.`}
        confirmLabel="Yes, mark it paid"
        busy={busy}
        error={error}
        onConfirm={onConfirm}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}

function CashPane({ amount, busy, onConfirm }: { amount: number; busy: boolean; onConfirm: () => void }) {
  const [given, setGiven] = useState("");
  const n = parseInt(given || "0", 10);
  const balance = Math.max(0, n - amount);
  const ready = n >= amount;
  return (
    <div>
      <div className="mt-4 text-center">
        <div className="text-[13px] text-[#7A8A82]">Cash handed to you</div>
        <div className="mt-1 flex items-baseline justify-center gap-0.5">
          <span className="text-[26px] font-bold text-[#141A17]">₹</span>
          <span className={`text-[44px] font-extrabold tracking-[-0.04em] ${given ? "text-[#141A17]" : "text-[#C4CDC8]"}`}>
            {given || "0"}
          </span>
        </div>
      </div>
      <Keypad onPress={(k) => setGiven((c) => pressDigits(c, k, 5))} />
      {balance > 0 && (
        <div className="mt-3.5 rounded-[16px] bg-[#F7F9F8] px-[18px] py-4">
          <div className="flex justify-between text-[14px] text-[#7A8A82]">
            <span>Order amount</span>
            <span>{rupee(amount)}</span>
          </div>
          <div className="mt-2 flex justify-between text-[14px] text-[#7A8A82]">
            <span>Cash given</span>
            <span>{rupee(n)}</span>
          </div>
          <div className="my-3 h-px bg-[#E7EBE9]" />
          <div className="flex items-baseline justify-between">
            <span className="text-[15px] font-bold text-[#141A17]">Balance to return</span>
            <span className="text-[24px] font-extrabold tracking-[-0.02em] text-[#B4601C]">{rupee(balance)}</span>
          </div>
        </div>
      )}
      <button
        type="button"
        onClick={onConfirm}
        disabled={!ready || busy}
        className="mt-4 flex h-14 w-full items-center justify-center rounded-[16px] text-[17px] font-bold"
        style={{ background: ready ? "#141A17" : "#F4F6F4", color: ready ? "#fff" : "#A3AFA9" }}
      >
        {busy ? "Saving…" : !ready ? "Enter the cash received" : balance > 0 ? `Confirm · ${rupee(balance)} returned` : `Confirm cash ${rupee(amount)}`}
      </button>
    </div>
  );
}

// ── Handover sheet ──────────────────────────────────────────────────────────
function HandoverSheet({ cashInHand, onDone }: { cashInHand: number; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function confirm() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/rider/close", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount: cashInHand }),
    });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(j.error ?? "Could not record the handover.");
      return;
    }
    onDone();
  }
  return (
    <div>
      <div className="text-center">
        <div className="text-[21px] font-extrabold tracking-[-0.02em] text-[#141A17]">Hand over cash</div>
        <div className="mt-1.5 text-[14px] text-[#7A8A82]">Mark the cash you gave the admin</div>
      </div>
      <div className="mt-[18px] rounded-[16px] bg-[#F7F9F8] px-[18px] py-4 text-center">
        <div className="text-[13px] text-[#7A8A82]">Cash in hand</div>
        <div className="mt-1 text-[40px] font-extrabold tracking-[-0.04em] text-[#0A5C39]">{rupee(cashInHand)}</div>
      </div>
      {error && <p className="mt-3 text-center text-[13px] text-[#B4601C]">{error}</p>}
      <button
        type="button"
        onClick={confirm}
        disabled={busy || cashInHand <= 0}
        className="mt-4 flex h-14 w-full items-center justify-center rounded-[16px] bg-[#141A17] text-[17px] font-bold text-white disabled:opacity-60"
      >
        {busy ? "Recording…" : `Confirm handover · ${rupee(cashInHand)}`}
      </button>
      <p className="mt-2.5 text-center text-[12px] text-[#7A8A82]">Hands over your full cash in hand to the admin.</p>
    </div>
  );
}

/** Marks a pickup or partner order among a rider's ordinary deliveries. */
function HandoffTag({ stop }: { stop: RiderStop }) {
  if (stop.delivery_method !== "pickup" && stop.delivery_method !== "home_partner") return null;
  const pickup = stop.delivery_method === "pickup";
  return (
    <span
      className="inline-block shrink-0 rounded-[6px] px-1.5 py-[1px] align-[1px] text-[10px] font-extrabold uppercase tracking-[0.08em]"
      style={{ background: pickup ? "#F2F8F4" : "#EAF2FB", color: pickup ? "#0A5C39" : "#1D4F86" }}
    >
      {pickup ? "Pickup" : "Partner"}
    </span>
  );
}
