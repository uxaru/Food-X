"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Filter, Phone, Search } from "lucide-react";
import { rupee } from "@/lib/format";
import { ALL_TIME, SUMMARY_DAYS, moneyTag, settlementRank, settlementStage } from "@/lib/settlement";
import { SettlementStages } from "@/components/SettlementStages";
import type {
  DaySettlement,
  OverallSettlement,
  RiderSettlement,
  SettlementOrder,
} from "@/lib/db/handovers";
import { Sheet } from "@/components/ui/BottomSheet";
import { SHORTFALL_REASONS } from "@/lib/handoverReasons";

type ModeFilter = "All" | "Cash" | "UPI";
type StatusFilter = "All" | "Delivered" | "Not delivered";

export function PaymentTab({
  day,
  overall,
  summaryDue,
  duesByDate,
  cashByDate,
  today,
  onDueChange,
}: {
  day: DaySettlement;
  /** Lifetime totals; still the source of the day strip's per-day figures. */
  overall: OverallSettlement;
  /** Outstanding across the summary window — the strip's summary chip. */
  summaryDue: number;
  /** Outstanding per ISO date, for the day-strip subtitles. */
  duesByDate: Record<string, number>;
  /** Cash collected per ISO date — what a fully settled day shows instead. */
  cashByDate: Record<string, number>;
  today: string;
  /** Lets the shell badge show the live outstanding total. */
  onDueChange?: (due: number) => void;
}) {
  const router = useRouter();
  const [sheet, setSheet] = useState<null | "filters" | "rider">(null);
  const [activeRiderId, setActiveRiderId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [campaign, setCampaign] = useState("All");
  const [mode, setMode] = useState<ModeFilter>("All");
  const [status, setStatus] = useState<StatusFilter>("All");

  // Every-day-combined view: rows arrive already folded per rider, carrying a
  // per-day breakdown instead of per-order detail.
  const allTime = day.date === ALL_TIME;

  // Filters cascade to the overview, the tab counts, the rows AND the order list
  // inside the rider sheet — all from this one derived list, so a filtered
  // overview always equals the sum of the filtered rows.
  const riders = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Nothing to re-aggregate in the all-time view, and the campaign / mode /
    // delivery filters are day-scoped (they are hidden there), so only the
    // name search applies.
    if (allTime) {
      return day.riders.filter((r) => !q || r.name.toLowerCase().includes(q));
    }
    return day.riders
      .map((r) => {
        const orders = r.orders.filter((o) => {
          if (campaign !== "All" && o.campaign !== campaign) return false;
          if (mode !== "All" && o.mode !== mode) return false;
          if (status !== "All") {
            const done = o.delivery_status === "delivered";
            if (status === "Delivered" ? !done : done) return false;
          }
          return true;
        });
        // Sum the same per-order figures the server used, so an unfiltered view
        // reproduces the server totals exactly — money counts wherever it was
        // recorded, delivered or not.
        const done = orders.filter((o) => o.delivery_status === "delivered");
        const cash = round2(orders.reduce((s, o) => s + o.cash, 0));
        const upi = round2(orders.reduce((s, o) => s + o.upi, 0));
        // Handovers are not per-order, so cap them at the filtered cash — a
        // filtered view must never claim more was handed over than it shows.
        const handed = Math.min(r.handed_over, cash);
        return {
          ...r,
          orders,
          deliveries: done.length,
          assigned: orders.length - done.length,
          cash_collected: cash,
          upi_collected: upi,
          handed_over: handed,
          pending: round2(Math.max(0, cash - handed)),
        } satisfies RiderSettlement;
      })
      .filter((r) => r.orders.length > 0)
      .filter(
        (r) =>
          !q ||
          r.name.toLowerCase().includes(q) ||
          r.orders.some((o) => o.customer_name.toLowerCase().includes(q)),
      );
  }, [day.riders, query, campaign, mode, status, allTime]);

  const owing = riders.filter((r) => r.pending > 0);
  const totals = useMemo(
    () => ({
      cash: riders.reduce((s, r) => s + r.cash_collected, 0),
      handed: riders.reduce((s, r) => s + r.handed_over, 0),
      upi: riders.reduce((s, r) => s + r.upi_collected, 0),
      pending: riders.reduce((s, r) => s + r.pending, 0),
      deliveries: riders.reduce((s, r) => s + r.deliveries, 0),
      assigned: riders.reduce((s, r) => s + r.assigned, 0),
    }),
    [riders],
  );

  useEffect(() => {
    onDueChange?.(totals.pending);
  }, [totals.pending, onDueChange]);

  // One list, ordered by what still needs doing: money to collect first, then
  // rounds still out, then riders who are done. That ordering is why there is
  // no Owing/Settled/All switch — the work is already at the top.
  const ordered = useMemo(
    () =>
      [...riders].sort(
        (a, b) =>
          settlementRank(a) - settlementRank(b) ||
          b.pending - a.pending ||
          b.deliveries - a.deliveries ||
          a.name.localeCompare(b.name),
      ),
    [riders],
  );
  // All-time answers one question — who still owes — so a rider who has settled
  // every round has nothing to show there.
  const rows = allTime ? ordered.filter((r) => r.pending > 0) : ordered;
  const active = riders.find((r) => r.rider_id === activeRiderId) ?? null;
  const activeFilters = allTime
    ? query
      ? 1
      : 0
    : (campaign !== "All" ? 1 : 0) +
      (mode !== "All" ? 1 : 0) +
      (status !== "All" ? 1 : 0) +
      (query ? 1 : 0);

  return (
    <div>
      <DayStrip
        today={today}
        selected={day.date}
        dues={duesByDate}
        collected={cashByDate}
        allTimeDue={summaryDue}
      />

      <div className="mx-auto flex max-w-[440px] flex-col gap-3.5 px-[18px] pb-8 pt-[18px]">
        {/* One overview per view: the selected day, or every day combined behind
            the ALL TIME chip. They used to share a swipeable rail, which meant
            the lifetime total sat under every day — the same figure twice, one
            of them ignoring the day you had just picked. */}
        {allTime ? (
          <OverviewCard
            eyebrow={`DUE FROM RIDERS · LAST ${SUMMARY_DAYS} DAYS`}
            corner={`${SUMMARY_DAYS} days`}
            // Computed from the rows underneath rather than the lifetime RPC,
            // so the card cannot disagree with the list it heads.
            amount={totals.pending}
            sub={`${owing.length === 1 ? "1 rider" : `${owing.length} riders`} still to settle`}
            cash={totals.cash}
            handed={totals.handed}
            upi={totals.upi}
            // The rider rows under it carry the collected / handed split per
            // rider, so the card shows just what is left to settle.
            amountOnly
          />
        ) : (
          <OverviewCard
            eyebrow="DUE FROM RIDERS"
            corner={longDate(day.date)}
            amount={totals.pending}
            sub={`${owing.length === 1 ? "1 rider" : `${owing.length} riders`} holding cash · ${
              totals.deliveries
            } ${totals.deliveries === 1 ? "delivery" : "deliveries"}${
              totals.assigned ? ` · ${totals.assigned} still out` : ""
            }`}
            cash={totals.cash}
            handed={totals.handed}
            upi={totals.upi}
          />
        )}


        {/* Search + filters */}
        <div className="flex gap-2.5">
          <div className="flex h-[46px] flex-1 items-center gap-2.5 rounded-[14px] border border-[#E3E8E5] bg-white px-3.5">
            <Search className="h-[17px] w-[17px] shrink-0 text-[#9AA8A1]" strokeWidth={2.2} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={allTime ? "Rider name" : "Rider or customer name"}
              className="min-w-0 flex-1 bg-transparent text-[15px] text-[#141A17] outline-none placeholder:text-[#9AA8A1]"
            />
          </div>
          {!allTime && (
          <button
            type="button"
            onClick={() => setSheet("filters")}
            aria-label="Filters"
            className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-[14px] border"
            style={{
              borderColor: activeFilters ? "#DC2626" : "#E3E8E5",
              background: activeFilters ? "#DC2626" : "#fff",
            }}
          >
            <Filter
              className="h-[18px] w-[18px]"
              strokeWidth={2.2}
              style={{ color: activeFilters ? "#fff" : "#141A17" }}
            />
          </button>
          )}
        </div>

        {rows.map((r) => (
          <RiderRow
            key={r.rider_id}
            rider={r}
            onOpen={() => {
              setActiveRiderId(r.rider_id);
              setSheet("rider");
            }}
          />
        ))}

        {rows.length === 0 && (
          <div className="rounded-[18px] bg-white px-5 py-7 text-center shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
            <div className="text-[15px] font-bold text-[#141A17]">
              {activeFilters ? "Nothing matches" : allTime ? "All settled" : "No rounds"}
            </div>
            <div className="mt-1.5 text-[13px] leading-[1.45] text-[#7A8A82]">
              {allTime
                ? query
                  ? `No rider named “${query}” is holding cash.`
                  : "Every rider has handed over everything they collected."
                : status === "Not delivered"
                  ? "Every stop on this day has been delivered."
                  : activeFilters
                    ? "No rider matches these filters. Clear them to see the whole day."
                    : // The day list now shows every rider, settled ones included,
                      // so an empty list means nobody was out at all.
                      "No rider has a round on this day."}
            </div>
          </div>
        )}
      </div>

      {/* Filter sheet */}
      <Sheet open={sheet === "filters"} onClose={() => setSheet(null)}>
        <div className="flex items-center justify-between">
          <div className="text-[20px] font-extrabold tracking-[-0.02em] text-[#141A17]">Filters</div>
          <button
            type="button"
            onClick={() => {
              setCampaign("All");
              setMode("All");
              setStatus("All");
            }}
            className="text-[14px] font-bold text-[#DC2626]"
          >
            Clear all
          </button>
        </div>
        <FilterGroup
          label="CAMPAIGN"
          values={["All", ...day.campaigns]}
          selected={campaign}
          onPick={setCampaign}
        />
        <FilterGroup
          label="DELIVERY"
          values={["All", "Delivered", "Not delivered"]}
          selected={status}
          onPick={(v) => setStatus(v as StatusFilter)}
        />
        <FilterGroup
          label="PAYMENT MODE"
          values={["All", "Cash", "UPI"]}
          selected={mode}
          onPick={(v) => setMode(v as ModeFilter)}
        />
        <button
          type="button"
          onClick={() => setSheet(null)}
          className="mt-[26px] flex h-[54px] w-full items-center justify-center rounded-[16px] bg-[#141A17] text-[16px] font-bold text-white hover:bg-black"
        >
          Show {rows.length} {rows.length === 1 ? "rider" : "riders"}
        </button>
      </Sheet>

      {/* Rider sheet */}
      <Sheet open={sheet === "rider"} onClose={() => setSheet(null)}>
        {active && (
          <RiderSheet
            // Remount per rider so a stop selection can never carry across to
            // the next rider's sheet and settle the wrong orders.
            key={active.rider_id}
            rider={active}
            date={day.date}
            today={today}
            onDone={() => {
              setSheet(null);
              router.refresh();
            }}
          />
        )}
      </Sheet>
    </div>
  );
}

function OverviewCard({
  eyebrow,
  corner,
  amount,
  sub,
  cash,
  handed,
  upi,
  footnote,
  amountOnly = false,
}: {
  eyebrow: string;
  corner: string;
  amount: number;
  sub: string;
  cash: number;
  handed: number;
  upi: number;
  footnote?: string;
  /**
   * Drop everything except what is still to be settled. The collected / handed
   * over / UPI split answers "what happened on this round", which is a question
   * about a day — across every day combined it is just a running total that
   * buries the one figure the card exists to show.
   */
  amountOnly?: boolean;
}) {
  return (
    <div className="h-full rounded-[22px] bg-[#450A0A] px-5 py-[22px] text-white">
      <div className="flex items-baseline justify-between gap-3">
        <div className="text-[11px] font-extrabold tracking-[0.16em] text-white/60">{eyebrow}</div>
        <div className="shrink-0 text-[12px] font-bold text-white/60">{corner}</div>
      </div>
      <div className="mt-2.5 text-[40px] font-extrabold leading-[1.05] tracking-[-0.035em]">
        {rupee(amount)}
      </div>
      <div className="mt-1.5 text-[13px] text-white/65">{sub}</div>
      {!amountOnly && (
        <>
      <div className="mt-5 flex gap-2.5">
        <div className="flex-1 rounded-[14px] bg-white/[0.09] px-3.5 py-[13px]">
          <div className="text-[11px] font-bold tracking-[0.1em] text-white/55">CASH COLLECTED</div>
          <div className="mt-[5px] text-[20px] font-extrabold tracking-[-0.02em]">{rupee(cash)}</div>
        </div>
        <div className="flex-1 rounded-[14px] bg-white/[0.09] px-3.5 py-[13px]">
          <div className="text-[11px] font-bold tracking-[0.1em] text-white/55">HANDED OVER</div>
          <div className="mt-[5px] text-[20px] font-extrabold tracking-[-0.02em] text-[#FCA5A5]">
            {rupee(handed)}
          </div>
        </div>
      </div>
      {/* UPI never enters the handover maths and must stay visibly separate. */}
      <div className="mt-3.5 flex justify-between border-t border-white/[0.12] pt-3.5 text-[13px] text-white/55">
        <span>Collected by UPI (no handover)</span>
        <span className="font-bold text-white/85">{rupee(upi)}</span>
      </div>
      {footnote && <div className="mt-2.5 text-[12px] text-white/40">{footnote}</div>}
        </>
      )}
    </div>
  );
}

function FilterGroup({
  label,
  values,
  selected,
  onPick,
}: {
  label: string;
  values: string[];
  selected: string;
  onPick: (v: string) => void;
}) {
  return (
    <div className="mt-5">
      <div className="text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">{label}</div>
      <div className="mt-[11px] flex flex-wrap gap-2">
        {values.map((v) => {
          const on = selected === v;
          return (
            <button
              key={v}
              type="button"
              onClick={() => onPick(v)}
              className="rounded-full border px-3.5 py-2.5 text-[14px] font-bold"
              style={{
                borderColor: on ? "#DC2626" : "#E3E8E5",
                background: on ? "#DC2626" : "#fff",
                color: on ? "#fff" : "#54655C",
              }}
            >
              {v}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Day strip ---------- */

function DayStrip({
  today,
  selected,
  dues,
  collected,
  allTimeDue,
}: {
  today: string;
  /** An ISO date, or ALL_TIME when the every-day view is open. */
  selected: string;
  dues: Record<string, number>;
  collected: Record<string, number>;
  /** Outstanding across every day — the figure under the ALL TIME chip. */
  allTimeDue: number;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLAnchorElement>(null);
  const dowNames = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  const isAllTime = selected === ALL_TIME;
  // ALL TIME is not a date, so the calendar still has to be anchored somewhere:
  // today's month, which is where the manager would look next.
  const anchor = isAllTime ? today : selected;

  // Tomorrow is the hard ceiling: there is nothing to settle for a day whose
  // round hasn't been dispatched, so those chips would only ever read ₹0.
  const maxIso = useMemo(() => addDays(today, 1), [today]);

  const { days, monthLabel, prevIso, nextIso } = useMemo(() => {
    const [y, m] = anchor.split("-").map(Number);
    const first = new Date(Date.UTC(y, m - 1, 1));
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();

    const out: {
      iso: string; dow: string; num: string; isToday: boolean; due: number; got: number;
    }[] = [];
    for (let d = 1; d <= lastDay; d++) {
      const dt = new Date(Date.UTC(y, m - 1, d));
      const iso = dt.toISOString().slice(0, 10);
      if (iso > maxIso) break;
      out.push({
        iso,
        dow: dowNames[dt.getUTCDay()],
        num: String(d),
        isToday: iso === today,
        due: dues[iso] ?? 0,
        got: collected[iso] ?? 0,
      });
    }

    // Month arrows land on the same day-of-month where it exists, clamped to the
    // month's length and never past tomorrow.
    const step = (delta: number): string | null => {
      const target = new Date(Date.UTC(y, m - 1 + delta, 1));
      const ty = target.getUTCFullYear();
      const tm = target.getUTCMonth();
      const len = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
      const day = Math.min(Number(anchor.slice(8, 10)), len);
      const iso = new Date(Date.UTC(ty, tm, day)).toISOString().slice(0, 10);
      if (iso > maxIso) {
        // Falling off the end: offer the last selectable day of that month.
        const capped = new Date(Date.UTC(ty, tm, 1)).toISOString().slice(0, 10);
        return capped > maxIso ? null : maxIso;
      }
      return iso;
    };

    return {
      days: out,
      monthLabel: `${MONTHS_LONG[m - 1]} ${y}`,
      prevIso: step(-1),
      nextIso: step(1),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor, today, maxIso, dues, collected]);

  // Lands on the selected day, scrolled into view.
  useEffect(() => {
    const box = scrollerRef.current;
    const chip = selectedRef.current;
    if (!box || !chip) return;
    box.scrollLeft +=
      chip.getBoundingClientRect().left -
      box.getBoundingClientRect().left -
      (box.clientWidth - chip.offsetWidth) / 2;
  }, [selected, days]);

  return (
    <div className="border-b border-[#EEF1EF] bg-white pb-3.5 pt-3">
      <div className="mx-auto mb-2.5 flex max-w-[440px] items-center justify-between px-[18px]">
        <MonthArrow iso={prevIso} dir="prev" />
        <div className="text-[12px] font-bold uppercase tracking-[0.14em] text-[#54655C]">
          {monthLabel}
        </div>
        <MonthArrow iso={nextIso} dir="next" />
      </div>
      {/* No horizontal padding on the scroller itself: a sticky child's `left: 0`
          parks against the scrollport's PADDING edge, so an 18px pad left an
          18px window at the left where day chips scrolled past in full view,
          beside the pinned card. The edge gutters are now carried by the pinned
          card and the trailing spacer instead, letting it sit flush. */}
      <div
        ref={scrollerRef}
        className="no-scrollbar mx-auto flex max-w-[440px] gap-2.5 overflow-x-auto"
      >
        {/* Pinned to the left corner so the every-day total stays reachable
            however far into the month you have scrolled. The white gutter behind
            it hides the chips passing underneath. */}
        <div className="sticky left-0 z-10 shrink-0 bg-white pl-[18px] pr-2.5">
          <a
            href="/admin/delivery?tab=payment&date=all"
            aria-current={isAllTime}
            // Always filled dark green, deeper when it is the open view. It is
            // not one of the days, so it should not look like an unselected one.
            // `h-full` keeps it the same height as the day chips beside it now
            // that its content no longer sets that height.
            className="flex h-full w-[58px] flex-col justify-center rounded-[16px] pb-2.5 pt-[11px] text-center"
            style={{ background: isAllTime ? "#450A0A" : "#DC2626" }}
          >
            <div className="text-[10px] font-extrabold leading-[1.1] tracking-[0.06em] text-white/70">
              LAST
              <br />
              {SUMMARY_DAYS}D
            </div>
            {/* The outstanding total is the point of the chip, so it gets the
                room the Σ was taking. */}
            <div
              className="mt-[7px] text-[14px] font-extrabold leading-none tracking-[-0.01em]"
              style={{ color: allTimeDue > 0 ? "#F5B98A" : "#8FD3AC" }}
            >
              {allTimeDue > 0 ? shortRupee(allTimeDue) : "–"}
            </div>
          </a>
        </div>
        {days.map((d) => {
          const on = d.iso === selected;
          return (
            <a
              key={d.iso}
              ref={on ? selectedRef : undefined}
              href={`/admin/delivery?tab=payment&date=${d.iso}`}
              className="w-[58px] shrink-0 rounded-[16px] border pb-2.5 pt-[11px] text-center"
              style={{
                borderColor: on ? "#141A17" : "#EEF1EF",
                background: on ? "#141A17" : "#fff",
              }}
            >
              <div
                className="text-[10px] font-extrabold tracking-[0.1em]"
                style={{ color: on ? "rgba(255,255,255,.75)" : "#9AA8A1" }}
              >
                {d.isToday ? "TODAY" : d.dow}
              </div>
              <div
                className="mt-1 text-[20px] font-extrabold leading-none tracking-[-0.02em]"
                style={{ color: on ? "#fff" : "#141A17" }}
              >
                {d.num}
              </div>
              {/* Outstanding for that day in amber — the reason to tap it. Once
                  a day is settled it shows what the riders collected, in green,
                  so a fully reconciled day still reads as a day that happened;
                  a dash now means only that no cash moved at all. */}
              <div
                className="mt-[5px] text-[10px] font-bold leading-none"
                style={{
                  color:
                    d.due > 0
                      ? on ? "#F5B98A" : "#B4601C"
                      : d.got > 0
                        ? on ? "#8FD3AC" : "#DC2626"
                        : on ? "rgba(255,255,255,.4)" : "#C4CDC8",
                }}
              >
                {d.due > 0 ? shortRupee(d.due) : d.got > 0 ? shortRupee(d.got) : "–"}
              </div>
            </a>
          );
        })}
        {/* Carries the right-hand gutter the scroller's padding used to give. */}
        <div aria-hidden="true" className="w-[18px] shrink-0" />
      </div>
    </div>
  );
}

function MonthArrow({ iso, dir }: { iso: string | null; dir: "prev" | "next" }) {
  const label = dir === "prev" ? "Previous month" : "Next month";
  const path = dir === "prev" ? "M15 5.5 8.5 12 15 18.5" : "M9 5.5 15.5 12 9 18.5";
  if (!iso) {
    return (
      <span aria-hidden="true" className="grid h-8 w-8 place-items-center opacity-25">
        <Chevron path={path} />
      </span>
    );
  }
  return (
    <a
      href={`/admin/delivery?tab=payment&date=${iso}`}
      aria-label={label}
      className="grid h-8 w-8 place-items-center rounded-full hover:bg-[#F4F6F4]"
    >
      <Chevron path={path} />
    </a>
  );
}

function Chevron({ path }: { path: string }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="#54655C"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}

/* ---------- Rider row ---------- */

function RiderRow({ rider, onOpen }: { rider: RiderSettlement; onOpen: () => void }) {
  const owes = rider.pending > 0;
  const pct = rider.cash_collected
    ? Math.round((rider.handed_over / rider.cash_collected) * 100)
    : 100;
  // Money only — see moneyTag(). Undelivered stops are reported in the subtitle
  // below, beside the delivery count, where they read as a delivery fact.
  const tag = moneyTag(rider);
  // A settled rider has ₹0 pending by definition, so the pending figure would
  // read ₹0 on every settled row. Show what the rider actually brought in.
  const amount = owes ? rider.pending : round2(rider.cash_collected + rider.upi_collected);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full rounded-[18px] bg-white p-4 text-left shadow-[0_1px_3px_rgba(16,32,24,0.07)]"
    >
      <div className="flex items-center gap-3">
        <span
          className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-[12px] text-[15px] font-extrabold"
          style={{
            background: owes ? "#FBEEE4" : "#FEF2F2",
            color: owes ? "#B4601C" : "#DC2626",
          }}
        >
          {rider.name.trim()[0]?.toUpperCase() ?? "?"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-bold leading-[1.3] text-[#141A17]">
            {rider.name}
          </span>
          <span className="mt-[3px] block text-[13px] text-[#7A8A82]">
            {rider.deliveries === 1 ? "1 delivery" : `${rider.deliveries} deliveries`}
            {rider.assigned > 0 ? ` · ${rider.assigned} still out` : ""} ·{" "}
            {rupee(rider.cash_collected)} cash
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span
            className="block text-[17px] font-extrabold tracking-[-0.01em]"
            style={{ color: owes ? "#B4601C" : "#DC2626" }}
          >
            {rupee(amount)}
          </span>
          <span
            className="mt-[3px] block text-[11px] font-extrabold tracking-[0.08em]"
            style={{ color: owes ? "#9AA8A1" : "#DC2626" }}
          >
            {tag}
          </span>
        </span>
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#C4CDC8"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="shrink-0"
        >
          <path d="M9 5.5 15.5 12 9 18.5" />
        </svg>
      </div>
      {rider.cash_collected > 0 && (
        <>
          <div className="mt-3.5 h-1.5 overflow-hidden rounded-full bg-[#EEF1EF]">
            <div
              className="h-full rounded-full transition-[width] duration-300"
              style={{ width: `${pct}%`, background: owes ? "#B4601C" : "#DC2626" }}
            />
          </div>
          <SettlementStages
            className="mt-3"
            stage={settlementStage(rider.cash_collected, rider.handed_over, rider.receipts)}
          />
        </>
      )}
    </button>
  );
}

/* ---------- Rider sheet ---------- */

function RiderSheet({
  rider,
  date,
  today,
  onDone,
}: {
  rider: RiderSettlement;
  date: string;
  today: string;
  onDone: () => void;
}) {
  // Pre-filled with the full pending amount — the common case is one tap.
  const [receive, setReceive] = useState(String(Math.round(rider.pending) || ""));
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Stop selection for "mark settled" — see settleSelected() below.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [settleMethod, setSettleMethod] = useState<"cash" | "upi">("cash");
  /**
   * Two ways to settle the same money, one at a time. Typing a total is fastest
   * for the usual "he handed me the lot"; picking stops is for when only some of
   * the round came back. Showing both at once meant a keypad and a selectable
   * list competing for the same confirmation.
   */
  const [settleTab, setSettleTab] = useState<"amount" | "stops">("amount");
  const [settling, setSettling] = useState(false);
  const [settleError, setSettleError] = useState<string | null>(null);

  const recv = parseInt(receive || "0", 10);
  const shortfall = Math.max(0, Math.round(rider.pending) - recv);
  const isPartial = recv > 0 && shortfall > 0;
  const ready = recv > 0 && recv <= Math.round(rider.pending) && (!isPartial || !!reason);

  const cta =
    recv <= 0
      ? "Enter the amount received"
      : recv > Math.round(rider.pending)
        ? "More than pending"
        : !isPartial
          ? `Confirm ${rupee(recv)} received — settled`
          : !reason
            ? "Choose a reason for the shortfall"
            : `Confirm ${rupee(recv)} · ${rupee(shortfall)} still pending`;

  async function confirm() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/admin/cash-handovers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rider_id: rider.rider_id,
        date,
        amount: recv,
        reason: isPartial ? reason : null,
        note: note.trim() || null,
      }),
    });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(j.error ?? "Could not record the handover.");
      return;
    }
    onDone();
  }

  // The every-day view carries a per-day breakdown instead of per-order detail,
  // and has no single day to record a handover against.
  const allTime = date === ALL_TIME;
  const days = rider.days ?? [];

  // Every stop on the round, undelivered first — those are the ones that still
  // need chasing, and burying them under a finished list is how a half-done
  // round gets read as complete.
  const stops = [...rider.orders].sort(
    (a, b) => stopRank(a) - stopRank(b) || (a.order_no ?? "").localeCompare(b.order_no ?? ""),
  );
  // Money the rider is actually holding — the figure the list must reconcile
  // with. Delivered stops only, matching the rider totals above. A COD order the
  // rider hasn't recorded yet is not theirs to hand over; it is still to
  // collect, which is the delivery board's business.
  const cashTotal = round2(rider.orders.reduce((s, o) => s + o.cash, 0));
  // Delivered but billed on the customer's tab — no money was due at the door,
  // so these must not be reported as "paid online".
  const tabOrders = rider.orders.filter((o) => o.tab_term);

  // Two things can be picked from this list, and they do opposite jobs:
  //   cash in hand  -> hand it over (money leaves the rider)
  //   unpaid        -> record that it was paid (money arrives)
  // Both are selectable, but one batch cannot be both, so the action bar keys
  // off which kind is in the selection.
  const settleable = stops.filter(isSettleable);
  const cashStops = stops.filter(isCashInHand);
  const upiToVerify = stops.filter(isUpiToVerify);
  const pickedCash = cashStops.filter((o) => selected.has(o.id));
  const pickedUnpaid = settleable.filter((o) => selected.has(o.id));
  const pickedUpi = upiToVerify.filter((o) => selected.has(o.id));
  // Three kinds now, and no two of them do the same thing to the money. Any
  // combination is refused rather than guessed at.
  const mixedPick =
    [pickedCash.length, pickedUnpaid.length, pickedUpi.length].filter((n) => n > 0).length > 1;
  const selectedStops = pickedUnpaid;
  const selectedTotal = round2(pickedUnpaid.reduce((s, o) => s + o.amount, 0));
  const pickedCashTotal = round2(pickedCash.reduce((s, o) => s + o.cash, 0));
  const pickedUpiTotal = round2(pickedUpi.reduce((s, o) => s + o.upi, 0));

  // Picking stops settles exactly those stops. It is NOT a shortfall — whatever
  // is left simply has not come back yet, and asking "why is ₹760 short?" for a
  // deliberate two-stop settlement invents a problem. The shortfall reason
  // belongs to the keypad flow, where the manager meant to take the whole day.
  const handOverPending = pickedCashTotal > rider.pending + 0.01;
  const handReady = pickedCashTotal > 0 && !handOverPending;
  const handRemaining = round2(Math.max(0, rider.pending - pickedCashTotal));

  // There is only something to settle on a single day, and only while the rider
  // is still holding cash. Otherwise the sheet is a record, not a form, and the
  // stop list shows on its own.
  const canSettle = !allTime && rider.pending > 0;

  function toggle(id: string) {
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setSettleError(null);
  }

  async function handOverSelected() {
    if (!handReady || settling) return;
    setSettling(true);
    setSettleError(null);
    const res = await fetch("/api/admin/cash-handovers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rider_id: rider.rider_id,
        date,
        amount: pickedCashTotal,
        method: settleMethod,
        // Naming the stops is what tells the server this is a scoped
        // settlement rather than a short one, so no reason is demanded.
        order_ids: pickedCash.map((o) => o.id),
        note: `${pickedCash.length} ${pickedCash.length === 1 ? "stop" : "stops"} settled`,
      }),
    });
    const j = await res.json().catch(() => ({}));
    setSettling(false);
    if (!res.ok) {
      setSettleError(j.error ?? "Could not record the handover.");
      return;
    }
    setSelected(new Set());
    onDone();
  }

  /**
   * Confirm the rider's door-UPI collections actually landed. Records no money —
   * the payment rows already exist — it only moves the orders to 'paid'.
   */
  async function verifySelected() {
    if (!pickedUpi.length || settling) return;
    setSettling(true);
    setSettleError(null);
    const res = await fetch("/api/admin/payments/verify-upi", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order_ids: pickedUpi.map((o) => o.id) }),
    });
    const j = await res.json().catch(() => ({}));
    setSettling(false);
    if (!res.ok) {
      setSettleError(j.error ?? "Could not verify those payments.");
      return;
    }
    setSelected(new Set());
    onDone();
  }

  async function settleSelected() {
    if (!selectedStops.length || settling) return;
    setSettling(true);
    setSettleError(null);
    const res = await fetch("/api/admin/payments/settle-stops", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        order_ids: selectedStops.map((o) => o.id),
        method: settleMethod,
      }),
    });
    const j = await res.json().catch(() => ({}));
    setSettling(false);
    if (!res.ok) {
      setSettleError(j.error ?? "Could not settle those stops.");
      return;
    }
    setSelected(new Set());
    onDone();
  }
  // Same figure the rider row headlines, so the sheet reconciles with the list.
  const collected = round2(rider.cash_collected + rider.upi_collected);

  return (
    <div>
      <div className="flex items-start gap-3">
        <span className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-[14px] bg-[#FEF2F2] text-[18px] font-extrabold text-[#DC2626]">
          {rider.name.trim()[0]?.toUpperCase() ?? "?"}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[20px] font-extrabold leading-[1.25] tracking-[-0.02em] text-[#141A17]">
            {rider.name}
          </div>
          <div className="mt-1 text-[13px] text-[#7A8A82]">
            {rider.phone} ·{" "}
            {rider.deliveries === 1 ? "1 delivery" : `${rider.deliveries} deliveries`}
            {rider.assigned > 0 ? ` · ${rider.assigned} still out` : ""} ·{" "}
            {allTime
              ? days.length === 1
                ? "1 day"
                : `${days.length} days`
              : date === today
                ? "today"
                : longDate(date)}
          </div>
        </div>
        <a
          href={`tel:+91${rider.phone}`}
          aria-label={`Call ${rider.name}`}
          className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-full bg-[#DC2626] hover:bg-[#B91C1C]"
        >
          <Phone className="h-[18px] w-[18px] text-white" strokeWidth={2.2} />
        </a>
      </div>

      {/* Leads with the same total the rider row shows, then splits it by method.
          Without the split, an all-UPI rider reads as three ₹0 figures here while
          the row shows their full collection — the two look like a mismatch. */}
      <div className="mt-[18px] rounded-[16px] bg-[#F7F9F8] px-[18px] py-[15px]">
        <div className="text-[12px] text-[#7A8A82]">Collected</div>
        <div className="mt-[3px] text-[26px] font-extrabold tracking-[-0.02em] text-[#141A17]">
          {rupee(collected)}
        </div>
        <div className="mt-[2px] text-[12px] text-[#7A8A82]">
          {rupee(rider.cash_collected)} cash · {rupee(rider.upi_collected)} online
        </div>
        <div className="mt-[13px] flex gap-3 border-t border-[#E7EBE9] pt-[13px]">
          <Figure label="Handed over" value={rupee(rider.handed_over)} color="#DC2626" />
          <div className="w-px bg-[#E7EBE9]" />
          <Figure
            label="Pending"
            value={rupee(rider.pending)}
            color={rider.pending ? "#B4601C" : "#DC2626"}
          />
        </div>
        {rider.cash_collected > 0 && (
          <div className="mt-[13px] border-t border-[#E7EBE9] pt-[13px]">
            <SettlementStages
              stage={settlementStage(rider.cash_collected, rider.handed_over, rider.receipts)}
            />
          </div>
        )}
      </div>

      {allTime && rider.pending > 0 && (
        <div className="mt-4 rounded-[16px] bg-[#FBEEE4] px-[18px] py-4 text-[13px] leading-snug text-[#8F4A12]">
          <span className="font-bold">Pick a day to receive cash.</span> A handover settles one
          day&apos;s round, so there is no single day to record it against here. The days still
          owing are listed below.
        </div>
      )}

      {canSettle && (
        <div className="mt-4 flex gap-1.5 rounded-[14px] bg-[#E9EDEB] p-[5px]">
          {([
            { key: "amount", label: "Enter amount" },
            { key: "stops", label: "Pick stops" },
          ] as const).map((t) => {
            const on = settleTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setSettleTab(t.key);
                  // Leaving a tab abandons its half-finished input, so the other
                  // one cannot inherit a total the manager never confirmed.
                  setSelected(new Set());
                  setSettleError(null);
                }}
                className={`flex-1 rounded-[11px] py-[11px] text-[15px] font-bold ${
                  on ? "bg-white text-[#141A17] shadow-[0_1px_3px_rgba(16,32,24,0.1)]" : "text-[#7A8A82]"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      )}

      {canSettle && settleTab === "amount" && (
        <div className="mt-4 rounded-[18px] bg-[#F7F9F8] p-[18px]">
          <div className="flex items-baseline justify-between">
            <div className="text-[15px] font-bold text-[#141A17]">Receiving now</div>
            <div className="flex items-baseline gap-0.5">
              <span className="text-[18px] font-bold text-[#141A17]">₹</span>
              <span className="text-[30px] font-extrabold leading-none tracking-[-0.03em] text-[#141A17]">
                {receive || "0"}
              </span>
            </div>
          </div>

          <div className="mt-3.5 grid grid-cols-3 gap-2">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "del"].map((k) => (
              <button
                key={k}
                type="button"
                onClick={() =>
                  setReceive((cur) => {
                    if (k === "del") return cur.slice(0, -1);
                    if (k === "00") return (cur ? cur + "00" : "0").slice(0, 6);
                    return (cur + k).replace(/^0+(?=\d)/, "").slice(0, 6);
                  })
                }
                className={`grid h-[46px] place-items-center rounded-[12px] text-[19px] font-bold text-[#141A17] ${
                  k === "del" ? "bg-transparent" : "bg-white"
                }`}
              >
                {k === "del" ? "⌫" : k}
              </button>
            ))}
          </div>

          {isPartial && (
            <div>
              <div className="mt-4 text-[13px] font-bold text-[#8F4A12]">
                Why is {rupee(shortfall)} short?
              </div>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {SHORTFALL_REASONS.map((r) => {
                  const on = reason === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setReason(r)}
                      className="rounded-full border px-3 py-[9px] text-[13px] font-bold"
                      style={{
                        borderColor: on ? "#B4601C" : "#E3E8E5",
                        background: on ? "#B4601C" : "#fff",
                        color: on ? "#fff" : "#54655C",
                      }}
                    >
                      {r}
                    </button>
                  );
                })}
              </div>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Add a note (optional)"
                className="mt-2.5 h-[46px] w-full rounded-[13px] border border-[#E3E8E5] bg-white px-3.5 text-[14px] text-[#141A17] outline-none placeholder:text-[#9AA8A1]"
              />
            </div>
          )}

          {error && <p className="mt-3 text-[13px] font-semibold text-[#B4601C]">{error}</p>}

          <button
            type="button"
            onClick={confirm}
            disabled={!ready || busy}
            className="mt-3.5 flex h-[52px] w-full items-center justify-center rounded-[14px] text-[16px] font-bold"
            style={{
              background: ready ? "#141A17" : "#EEF1EF",
              color: ready ? "#fff" : "#A3AFA9",
              cursor: ready ? "pointer" : "default",
            }}
          >
            {busy ? "Recording…" : cta}
          </button>
          {recv !== Math.round(rider.pending) && (
            <button
              type="button"
              onClick={() => {
                setReceive(String(Math.round(rider.pending)));
                setReason(null);
              }}
              className="mt-3 w-full text-center text-[13px] font-bold text-[#DC2626]"
            >
              Use full {rupee(rider.pending)}
            </button>
          )}
        </div>
      )}

      {allTime ? (
        <>
          <div className="mt-6 flex items-baseline justify-between gap-2.5">
            <div className="text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">BY DAY</div>
            <div className="text-[12px] text-[#9AA8A1]">
              {days.filter((d) => d.pending > 0).length} owing
            </div>
          </div>
          <div className="mt-3 flex flex-col gap-2.5">
            {days.map((d) => (
              <a
                key={d.date}
                href={`/admin/delivery?tab=payment&date=${d.date}`}
                className="block rounded-[14px] border p-3.5"
                style={{ borderColor: d.pending > 0 ? "#F0DCC9" : "#E7EBE9" }}
              >
                <div className="flex items-baseline justify-between gap-2.5">
                  <div className="text-[15px] font-bold text-[#141A17]">{longDate(d.date)}</div>
                  <div
                    className="text-[16px] font-extrabold"
                    style={{ color: d.pending > 0 ? "#B4601C" : "#DC2626" }}
                  >
                    {d.pending > 0 ? rupee(d.pending) : "Settled"}
                  </div>
                </div>
                <div className="mt-1.5 text-[12px] text-[#7A8A82]">
                  {d.deliveries === 1 ? "1 delivery" : `${d.deliveries} deliveries`}
                  {d.assigned > 0 ? ` · ${d.assigned} still out` : ""} · {rupee(d.cash)} cash ·{" "}
                  {rupee(d.handed)} handed over
                </div>
                {d.stage.collected && <SettlementStages className="mt-2.5" stage={d.stage} />}
              </a>
            ))}
            {days.length === 0 && (
              <div className="py-4 text-center text-[13px] text-[#9AA8A1]">
                No rounds recorded for this rider yet.
              </div>
            )}
          </div>
        </>
      ) : canSettle && settleTab !== "stops" ? null : (
        <>
      {/* What is selected, at the top where the list starts — the sticky action
          bar at the bottom is for committing it, not for reading the total off. */}
      {selected.size > 0 && (
        <div className="mt-4 rounded-[16px] bg-[#FEF2F2] px-[18px] py-[13px]">
          <div className="flex items-baseline justify-between gap-3">
            <div className="text-[12px] font-bold tracking-[0.1em] text-[#DC2626]">
              {selected.size} SELECTED
            </div>
            <div className="text-[22px] font-extrabold tracking-[-0.02em] text-[#DC2626]">
              {rupee(
                mixedPick
                  ? pickedCashTotal + selectedTotal + pickedUpiTotal
                  : pickedCashTotal || selectedTotal || pickedUpiTotal,
              )}
            </div>
          </div>
          {pickedCash.length > 0 && !mixedPick && (
            <div className="mt-1 text-[12px] text-[#54655C]">
              {handRemaining > 0
                ? `${rupee(handRemaining)} of this rider's cash stays pending after this.`
                : "This clears everything the rider is holding."}
            </div>
          )}
        </div>
      )}

      <div className="mt-6 flex items-baseline justify-between gap-2.5">
        <div className="text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">STOPS</div>
        {selected.size > 0 ? (
          <button
            type="button"
            onClick={() => setSelected(new Set())}
            className="text-[12px] font-bold text-[#DC2626]"
          >
            Clear selection
          </button>
        ) : cashStops.length > 0 && rider.pending > 0 ? (
          <button
            type="button"
            onClick={() => setSelected(new Set(cashStops.map((o) => o.id)))}
            className="text-[12px] font-bold text-[#DC2626]"
          >
            Select all cash · {rupee(cashTotal)}
          </button>
        ) : settleable.length > 0 ? (
          <button
            type="button"
            onClick={() => setSelected(new Set(settleable.map((o) => o.id)))}
            className="text-[12px] font-bold text-[#DC2626]"
          >
            Select {settleable.length} unpaid
          </button>
        ) : upiToVerify.length > 0 ? (
          <button
            type="button"
            onClick={() => setSelected(new Set(upiToVerify.map((o) => o.id)))}
            className="text-[12px] font-bold text-[#DC2626]"
          >
            Select {upiToVerify.length} to verify
          </button>
        ) : (
          <div className="text-[12px] text-[#9AA8A1]">{rupee(cashTotal)} cash to hand over</div>
        )}
      </div>
      <div className="mt-3 flex flex-col gap-2.5">
        {stops.map((o) => {
          // Cash stops stop being pickable once the day is fully handed over —
          // there is nothing left to settle, and the server would reject it.
          const canPick =
            isSettleable(o) || isUpiToVerify(o) || (isCashInHand(o) && rider.pending > 0);
          return (
            <StopCard
              key={o.id}
              order={o}
              selectable={canPick}
              selected={canPick && selected.has(o.id)}
              onToggle={canPick ? () => toggle(o.id) : undefined}
            />
          );
        })}
        {stops.length === 0 && (
          <div className="py-4 text-center text-[13px] text-[#9AA8A1]">
            No stops on this round.
          </div>
        )}
        {stops.length > 0 && cashTotal === 0 && (
          <div className="py-1 text-center text-[13px] text-[#9AA8A1]">
            {tabOrders.length > 0
              ? `No cash at the door. ${tabOrders.length} ${
                  tabOrders.length === 1 ? "stop is" : "stops are"
                } on a weekly/monthly tab and still to be billed.`
              : "No cash to hand over — nothing was collected at the door."}
          </div>
        )}
      </div>

      {/* Sticks to the bottom of the sheet so a long round can be worked
          through without losing the action. */}
      {mixedPick && (
        <div className="sticky bottom-0 -mx-5 mt-4 border-t border-[#EEF1EF] bg-white px-5 pb-2 pt-3">
          <p className="text-[13px] leading-snug text-[#8F4A12]">
            <span className="font-bold">One kind at a time.</span> Cash stops get handed over,
            unpaid stops get marked as paid, and UPI stops get verified. Clear the selection
            and pick one.
          </p>
          <button
            type="button"
            onClick={() => setSelected(new Set())}
            className="mt-2.5 flex h-[46px] w-full items-center justify-center rounded-[14px] border-2 border-[#141A17] text-[15px] font-bold text-[#141A17]"
          >
            Clear selection
          </button>
        </div>
      )}

      {/* Handing the selected stops' cash to the manager — the common case, and
          the reason the cash stops sort to the top of the list. */}
      {!mixedPick && pickedCash.length > 0 && (
        <div className="sticky bottom-0 -mx-5 mt-4 border-t border-[#EEF1EF] bg-white px-5 pb-1 pt-3">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[13px] text-[#54655C]">
              Settled by <span className="font-bold text-[#141A17]">{rider.name.split(" ")[0]}</span>
            </div>
            <div className="flex gap-1.5 rounded-[11px] bg-[#E9EDEB] p-[3px]">
              {(["cash", "upi"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSettleMethod(m)}
                  className={`rounded-[9px] px-3 py-[7px] text-[13px] font-bold ${
                    settleMethod === m ? "bg-white text-[#141A17]" : "text-[#7A8A82]"
                  }`}
                >
                  {m === "cash" ? "Cash" : "UPI"}
                </button>
              ))}
            </div>
          </div>
          {settleError && (
            <p className="mt-2 text-[13px] font-semibold text-[#B4601C]">{settleError}</p>
          )}
          <button
            type="button"
            onClick={handOverSelected}
            disabled={!handReady || settling}
            className="mt-2.5 flex h-[52px] w-full items-center justify-center rounded-[14px] text-[16px] font-bold"
            style={{
              background: handReady ? "#141A17" : "#EEF1EF",
              color: handReady ? "#fff" : "#A3AFA9",
              cursor: handReady ? "pointer" : "default",
            }}
          >
            {settling
              ? "Recording…"
              : handOverPending
                ? "More than pending"
                : `Settle ${rupee(pickedCashTotal)} · ${
                    pickedCash.length === 1 ? "1 stop" : `${pickedCash.length} stops`
                  } by ${settleMethod === "cash" ? "cash" : "UPI"}`}
          </button>
        </div>
      )}

      {!mixedPick && selectedStops.length > 0 && (
        <div className="sticky bottom-0 -mx-5 mt-4 border-t border-[#EEF1EF] bg-white px-5 pb-1 pt-3">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[13px] font-bold text-[#141A17]">
              {selectedStops.length} selected · {rupee(selectedTotal)}
            </div>
            <div className="flex gap-1.5 rounded-[11px] bg-[#E9EDEB] p-[3px]">
              {(["cash", "upi"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSettleMethod(m)}
                  className={`rounded-[9px] px-3 py-[7px] text-[13px] font-bold ${
                    settleMethod === m ? "bg-white text-[#141A17]" : "text-[#7A8A82]"
                  }`}
                >
                  {m === "cash" ? "Cash" : "UPI"}
                </button>
              ))}
            </div>
          </div>
          {settleError && (
            <p className="mt-2 text-[13px] font-semibold text-[#B4601C]">{settleError}</p>
          )}
          {/* Cash collected at the door becomes money the rider is holding, so
              it lands in Pending above and is then cleared by the handover.
              UPI never passes through their hands. */}
          <p className="mt-2 text-[12px] leading-snug text-[#7A8A82]">
            {settleMethod === "cash"
              ? `Adds ${rupee(selectedTotal)} to what ${rider.name.split(" ")[0]} is holding, to hand over.`
              : "Recorded as paid online — nothing to hand over."}
          </p>
          <button
            type="button"
            onClick={settleSelected}
            disabled={settling}
            className="mt-2.5 flex h-[52px] w-full items-center justify-center rounded-[14px] bg-[#141A17] text-[16px] font-bold text-white hover:bg-black disabled:opacity-60"
          >
            {settling
              ? "Marking…"
              : `Mark ${rupee(selectedTotal)} settled · ${
                  selectedStops.length === 1 ? "1 stop" : `${selectedStops.length} stops`
                }`}
          </button>
        </div>
      )}

      {/* Confirming door-UPI money the rider reported. No method toggle and no
          amount to type — the payment rows already exist and this only says
          somebody checked they arrived. */}
      {!mixedPick && pickedUpi.length > 0 && (
        <div className="sticky bottom-0 -mx-5 mt-4 border-t border-[#EEF1EF] bg-white px-5 pb-1 pt-3">
          <div className="text-[13px] text-[#54655C]">
            Reported by <span className="font-bold text-[#141A17]">{rider.name.split(" ")[0]}</span>{" "}
            at the door
          </div>
          {settleError && (
            <p className="mt-2 text-[13px] font-semibold text-[#B4601C]">{settleError}</p>
          )}
          <p className="mt-2 text-[12px] leading-snug text-[#7A8A82]">
            Check these against the UPI statement first. Nothing to hand over — the money went
            straight to Food X.
          </p>
          <button
            type="button"
            onClick={verifySelected}
            disabled={settling}
            className="mt-2.5 flex h-[52px] w-full items-center justify-center rounded-[14px] bg-[#141A17] text-[16px] font-bold text-white hover:bg-black disabled:opacity-60"
          >
            {settling
              ? "Verifying…"
              : `Verify ${rupee(pickedUpiTotal)} received · ${
                  pickedUpi.length === 1 ? "1 stop" : `${pickedUpi.length} stops`
                }`}
          </button>
        </div>
      )}
        </>
      )}

      {rider.receipts.length > 0 && (
        <div>
          <div className="mt-6 text-[12px] font-bold tracking-[0.14em] text-[#7A8A82]">
            RECEIVED FROM THIS RIDER
          </div>
          {rider.receipts.map((h) => (
            <div key={h.id} className="flex items-center gap-3 border-b border-[#EEF1EF] py-[13px]">
              <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-[#FEF2F2]">
                <Check className="h-[15px] w-[15px] text-[#DC2626]" strokeWidth={3.2} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-bold text-[#141A17]">{rupee(h.amount)}</div>
                <div
                  className="mt-0.5 text-[13px]"
                  style={{ color: h.reason ? "#B4601C" : "#7A8A82" }}
                >
                  {h.reason ? h.reason + (h.note ? ` · ${h.note}` : "") : h.note || "Full amount"}
                  {h.method ? ` · by ${h.method === "cash" ? "cash" : "UPI"}` : ""}
                </div>
              </div>
              <div className="shrink-0 text-[13px] text-[#7A8A82]">{clockTime(h.received_at)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * One stop, labelled with where it is and what it settled to.
 *
 * The chip answers two questions the manager was previously left to infer from
 * an amount alone: did it land, and if so how was it paid. "Delivered · Not
 * paid" is deliberately its own state — a delivered COD stop with no payment
 * recorded is money still to collect, not money in the rider's pocket, and it
 * must not read the same as a settled one.
 */
function StopCard({
  order: o,
  selectable = false,
  selected = false,
  onToggle,
}: {
  order: SettlementOrder;
  /** Unpaid stops can be picked and settled in a batch. */
  selectable?: boolean;
  selected?: boolean;
  onToggle?: () => void;
}) {
  const meta = stopMeta(o);
  const body = (
    <>
      <div className="flex items-baseline justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {selectable && (
            <span
              aria-hidden="true"
              className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[6px] border-2"
              style={{
                borderColor: selected ? "#DC2626" : "#C4CDC8",
                background: selected ? "#DC2626" : "#fff",
              }}
            >
              {selected && <Check className="h-3 w-3 text-white" strokeWidth={3.5} />}
            </span>
          )}
          <span className="font-mono text-[11px] font-extrabold tracking-[0.06em] text-[#9AA8A1]">
            {o.order_no ?? "—"}
          </span>
        </div>
        <div className="flex shrink-0 items-baseline gap-1.5">
          <span
            className="text-[16px] font-extrabold"
            style={{ color: meta.strong ? "#141A17" : "#7A8A82" }}
          >
            {rupee(meta.amount)}
          </span>
          <span className="text-[11px] font-bold text-[#9AA8A1]">{meta.note}</span>
        </div>
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-2.5">
        <div className="min-w-0 truncate text-[15px] font-bold text-[#141A17]">
          {o.customer_name}
        </div>
        <span
          className="shrink-0 rounded-full px-2 py-[3px] text-[11px] font-extrabold tracking-[0.06em]"
          style={{ background: meta.bg, color: meta.fg }}
        >
          {meta.label}
        </span>
      </div>
      <div className="mt-1.5 text-[12px] text-[#7A8A82]">{o.campaign}</div>
    </>
  );

  if (!selectable) {
    return <div className="rounded-[14px] border border-[#E7EBE9] p-3.5">{body}</div>;
  }
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={selected}
      className="w-full rounded-[14px] border p-3.5 text-left transition-colors"
      style={{
        borderColor: selected ? "#DC2626" : "#E7EBE9",
        background: selected ? "#FEF2F2" : "#fff",
      }}
    >
      {body}
    </button>
  );
}

/**
 * A stop the delivery manager can settle from this screen: delivered, with no
 * payment recorded, and not on a weekly/monthly tab — that money is billed to
 * the customer later, so collecting it here would collect it twice.
 */
function isSettleable(o: SettlementOrder): boolean {
  return o.delivery_status === "delivered" && o.cash === 0 && o.upi === 0 && !o.tab_term;
}

/**
 * A door UPI collection the rider reported but nobody has verified yet.
 *
 * The rider's confirmation stops at 'received' because they cannot prove the
 * money arrived — only someone reading the VPA statement can. This is the
 * manager's queue for doing that. Once verified the order sits at 'paid' and
 * drops out of here.
 */
function isUpiToVerify(o: SettlementOrder): boolean {
  return (
    o.delivery_status === "delivered" &&
    o.upi > 0 &&
    o.cash === 0 &&
    !o.tab_term &&
    o.payment_status === "received"
  );
}

/**
 * Cash the rider is holding for this stop — what a handover is made of.
 *
 * Not gated on delivery status: a stop can be paid in cash at the door and left
 * unmarked, and that cash is in the rider's pocket either way. Gating it meant
 * the money counted toward what they owed but could not be selected to hand
 * over.
 */
function isCashInHand(o: SettlementOrder): boolean {
  return o.cash > 0;
}

/**
 * Order of the stop list, by what the manager standing in front of the rider
 * still has to do about it:
 *
 *   0  cash in hand      — the notes being counted out right now
 *   1  delivered, unpaid — money still to collect
 *   2  UPI to verify     — reported by the rider, not yet confirmed
 *   3  still out         — not back yet
 *   4  verified / on a tab — nothing to hand over, nothing to chase
 *
 * Verified-online and tab stops are the ones this screen has no business with,
 * so they sit at the bottom instead of pushing the cash down the page.
 */
function stopRank(o: SettlementOrder): number {
  if (isCashInHand(o)) return 0;
  if (isSettleable(o)) return 1;
  if (isUpiToVerify(o)) return 2;
  if (o.delivery_status !== "delivered") return 3;
  return 4;
}

/** Chip label, colours and which amount the card leads with, per stop state. */
function stopMeta(o: SettlementOrder): {
  label: string;
  bg: string;
  fg: string;
  amount: number;
  note: string;
  /** Cash in hand is the only figure printed in full black — it is the one
   *  that has to add up to the handover. */
  strong: boolean;
} {
  if (o.delivery_status !== "delivered") {
    return {
      label: o.delivery_status === "out" ? "Out for delivery" : "Assigned",
      bg: "#EEF1EF",
      fg: "#54655C",
      amount: o.cash > 0 ? o.cash : o.amount,
      // A stop can be paid — at the door or online — and still be sitting
      // undelivered, so the note must not blanket-claim it is "to collect".
      note:
        o.cash > 0
          ? "cash taken"
          : o.upi > 0
            ? "prepaid"
            : o.tab_term
              ? `${o.tab_term} bill`
              : "to collect",
      strong: false,
    };
  }
  if (o.cash > 0) {
    return {
      label: "Delivered · Cash",
      bg: "#FBEEE4",
      fg: "#B4601C",
      amount: o.cash,
      note: "cash",
      strong: true,
    };
  }
  if (o.upi > 0) {
    // Amber, not green: the rider says this arrived and nobody has checked. It
    // reads as an open item until a manager confirms it against the statement.
    return isUpiToVerify(o)
      ? {
          label: "Delivered · UPI to verify",
          bg: "#FBEEE4",
          fg: "#B4601C",
          amount: o.upi,
          note: "unverified",
          strong: false,
        }
      : {
          label: "Delivered · UPI",
          bg: "#FEF2F2",
          fg: "#DC2626",
          amount: o.upi,
          note: "online",
          strong: false,
        };
  }
  if (o.tab_term) {
    return {
      // Name the arrangement rather than the fact of one — "Monthly" says when
      // the money is due, which is the thing the manager needs to know.
      label: o.tab_term === "weekly" ? "Delivered · Weekly" : "Delivered · Monthly",
      bg: "#FEF2F2",
      fg: "#54655C",
      amount: o.amount,
      note: o.tab_term === "weekly" ? "weekly bill" : "monthly bill",
      strong: false,
    };
  }
  return {
    label: "Delivered · Not paid",
    bg: "#FBEEE4",
    fg: "#B4601C",
    amount: o.amount,
    note: "to collect",
    strong: false,
  };
}

function Figure({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="flex-1">
      <div className="text-[12px] text-[#7A8A82]">{label}</div>
      <div
        className="mt-[3px] text-[21px] font-extrabold tracking-[-0.02em]"
        style={{ color }}
      >
        {value}
      </div>
    </div>
  );
}

/* ---------- helpers ---------- */

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Compact enough to sit under a 58px chip: ₹1,295 -> ₹1.3k. */
function shortRupee(n: number): string {
  const v = Math.round(n);
  if (v >= 100000) return `₹${(v / 100000).toFixed(1)}L`;
  if (v >= 1000) return `₹${(v / 1000).toFixed(1)}k`;
  return `₹${v}`;
}

const MONTHS_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${DOW[dt.getUTCDay()]}, ${dt.getUTCDate()} ${MONTHS[dt.getUTCMonth()]}`;
}

function clockTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
}
