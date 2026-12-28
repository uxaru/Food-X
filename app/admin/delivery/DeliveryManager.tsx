"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { rupee } from "@/lib/format";
import type { DaySettlement, OverallSettlement } from "@/lib/db/handovers";
import type { OrderRow, MenuOption } from "@/lib/db/ops";
import type { Rider } from "@/lib/db/riders";
import { DeliveryKanban } from "./DeliveryKanban";
import { PaymentTab } from "./PaymentTab";

type RiderAvail = Rider & { available_today: boolean };

/**
 * Delivery | Payment shell. The two tabs are one dataset seen in two states —
 * the board's "done" counts and the payment figures both come from the same
 * orders, never from two counters.
 *
 * The tab lives in the URL so the day strip can link days without losing the
 * tab, and so a manager can bookmark/refresh into the Payment view.
 */
export function DeliveryManager({
  tab,
  board,
  day,
  overall,
  summaryDue,
  duesByDate,
  cashByDate,
  today,
  initialDue,
  campaignTabs,
}: {
  tab: "delivery" | "payment";
  /** Rendered on the server (it is a Link strip) and slotted into this tab. */
  campaignTabs: React.ReactNode;
  board: {
    date: string;
    menuId: string;
    orders: OrderRow[];
    riders: RiderAvail[];
    selectedMenu: MenuOption | null;
  } | null;
  day: DaySettlement;
  overall: OverallSettlement;
  /** Outstanding across the summary window, for the strip's summary chip. */
  summaryDue: number;
  duesByDate: Record<string, number>;
  cashByDate: Record<string, number>;
  today: string;
  initialDue: number;
}) {
  const router = useRouter();
  // Seeded from the server so the badge is right on first paint, then kept live
  // by the Payment tab as filters change what "due" means.
  const [due, setDue] = useState(initialDue);

  // Same-route ?tab= swap, so app/admin/loading.tsx never fires — the tab had no
  // pending state at all while the page refetched.
  const [isPending, startTransition] = useTransition();
  const [target, setTarget] = useState<"delivery" | "payment" | null>(null);

  function go(next: "delivery" | "payment") {
    const params = new URLSearchParams();
    if (next === "payment") {
      params.set("tab", "payment");
      params.set("date", day.date);
    } else if (board?.menuId) {
      params.set("menu", board.menuId);
    }
    const qs = params.toString();
    setTarget(next);
    startTransition(() =>
      router.replace(qs ? `/admin/delivery?${qs}` : "/admin/delivery"),
    );
  }

  return (
    <div className="-mx-4 -my-4 min-h-screen bg-[#F4F6F4] sm:-mx-6">
      <div className="border-b border-[#EEF1EF] bg-white px-5 pb-4 pt-3.5">
        <div className="mx-auto max-w-[440px]">
          <div className="flex items-baseline gap-[7px]">
            <span className="text-[19px] font-extrabold tracking-[-0.01em] text-[#141A17]">
              Food X
            </span>
            <span className="text-[13px] font-bold text-[#0A5C39]">Delivery manager</span>
          </div>
          <div className="mt-0.5 text-[11px] font-bold uppercase tracking-[0.16em] text-[#7A8A82]">
            {headerLine(tab === "payment" ? day.date : board?.date ?? day.date, board?.selectedMenu)}
          </div>

          <div className="mt-3.5 flex gap-1.5 rounded-[14px] bg-[#E9EDEB] p-[5px]">
            <button
              type="button"
              onClick={() => go("delivery")}
              disabled={isPending}
              aria-busy={isPending && target === "delivery"}
              className={`flex flex-1 items-center justify-center gap-[7px] rounded-[11px] py-[11px] text-center text-[15px] font-bold ${
                tab === "delivery"
                  ? "bg-white text-[#141A17] shadow-[0_1px_3px_rgba(16,32,24,0.1)]"
                  : "text-[#7A8A82]"
              }`}
            >
              {isPending && target === "delivery" && <TabSpinner />}
              Delivery
            </button>
            <button
              type="button"
              onClick={() => go("payment")}
              disabled={isPending}
              aria-busy={isPending && target === "payment"}
              className={`flex flex-1 items-center justify-center gap-[7px] rounded-[11px] py-[11px] text-[15px] font-bold ${
                tab === "payment"
                  ? "bg-white text-[#141A17] shadow-[0_1px_3px_rgba(16,32,24,0.1)]"
                  : "text-[#7A8A82]"
              }`}
            >
              {isPending && target === "payment" && <TabSpinner />}
              Payment
              {/* The reason the manager opens the tab — keep it. */}
              <span
                className="rounded-full px-[7px] py-0.5 text-[12px] font-extrabold"
                style={{
                  background: due > 0 ? "#FBEEE4" : "#F2F8F4",
                  color: due > 0 ? "#B4601C" : "#0A5C39",
                }}
              >
                {rupee(due)}
              </span>
            </button>
          </div>
        </div>
      </div>

      {tab === "payment" ? (
        <PaymentTab day={day} overall={overall} summaryDue={summaryDue} duesByDate={duesByDate} cashByDate={cashByDate} today={today} onDueChange={setDue} />
      ) : board ? (
        <div className="pt-4">
          {/* The board is always the live menu, so the campaign picker belongs
              to this tab only — Payment navigates by day instead. */}
          <div className="px-[18px] pb-4">{campaignTabs}</div>
          <DeliveryKanban
            date={board.date}
            menuId={board.menuId}
            orders={board.orders}
            riders={board.riders}
          />
        </div>
      ) : (
        <div className="mx-auto mt-6 max-w-[440px] px-[18px]">
          <div className="rounded-[18px] bg-white px-5 py-10 text-center shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
            <div className="text-[16px] font-bold text-[#141A17]">No live campaigns</div>
            <p className="mt-1.5 text-[13px] leading-[1.45] text-[#7A8A82]">
              Publish one in{" "}
              <a href="/admin/menu" className="font-bold text-[#0A5C39] underline">
                Campaigns
              </a>{" "}
              so customers can place orders.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const DOW = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

function headerLine(iso: string, menu: MenuOption | null | undefined): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const date = `${DOW[dt.getUTCDay()]}, ${dt.getUTCDate()} ${MONTHS[dt.getUTCMonth()]}`;
  return menu ? `${date} · ${menu.meal_type.toUpperCase()}` : date;
}

/** Matches the delivery manager's own palette rather than the admin brand green,
 *  which would clash with this screen's standalone styling. */
function TabSpinner() {
  return (
    <span className="inline-block h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-[#7A8A82]/30 border-t-[#0A5C39]" />
  );
}
