import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { firstGrantedRoute } from "@/lib/grants";
import { listAdminOrders } from "@/lib/db/ops";
import { listLiveCampaignSlots } from "@/lib/db/campaigns";
import { getMenuDetailById, listSoldOutStamps } from "@/lib/db/menus";
import { todayInTz } from "@/lib/db/riders";
import { formatMealLabel, formatTime12 } from "@/lib/format";
import { isPastCutoff } from "@/lib/cutoff";
import { grossOf, ordersPerDish, summarizeStages } from "@/lib/admin/today";
import {
  TodayDashboard,
  type DashCampaign,
  type DashItem,
  type DashSlot,
} from "./_dashboard/TodayDashboard";

export const dynamic = "force-dynamic";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Dish categories are stored as enum-ish strings ("PICKLE_PODI"); the group
 *  header should read like a menu section, not a database value. */
function groupLabel(category: string): string {
  return category.replace(/[_-]+/g, " ").trim() || "Dishes";
}

function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${DOW[dt.getUTCDay()]}, ${dt.getUTCDate()} ${MONTHS[dt.getUTCMonth()]} ${y}`;
}

export default async function AdminHome({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ menu?: string }>;
}) {
  const searchParams = await searchParamsPromise;
  // Sub-admins don't see the Today dashboard at all — bounce them straight to
  // their first granted page.
  const session = await getSession();
  if (
    session?.role === "admin" &&
    !session.isFullAdmin &&
    !session.grants.includes("today")
  ) {
    redirect(firstGrantedRoute(session.grants) ?? "/");
  }

  const today = todayInTz();
  const now = new Date();

  // Today + future stay visible regardless of cutoff_override — force-closing a
  // campaign should stop new orders, not erase the operational view of it. The
  // `meal_date >= today` bound now lives in SQL (it was the only filter this
  // page ever applied), and the money aggregation this used to pull is not read
  // anywhere below — `gross` and `stages` are derived from `orders` further down.
  const live = await listLiveCampaignSlots();

  const selected = live.find((c) => c.menu_id === searchParams.menu) ?? live[0] ?? null;

  // Every live campaign sits in one row — today's lunch and dinner beside an
  // upcoming festival special — so a campaign for a later day is never hidden
  // behind a date the dashboard isn't showing. The tag names the day.
  const slots: DashSlot[] = live.map((c) => ({
    menuId: c.menu_id,
    name: formatMealLabel(c.meal_type),
    cutoffLabel: `Cutoff ${formatTime12(c.cutoff_time)}`,
    tag: dayTag(c.meal_date, today),
  }));

  if (!selected) {
    return <TodayDashboard slots={slots} campaign={null} items={[]} dateLabel={longDate(today)} />;
  }

  // menu_id is filtered in SQL rather than in JS afterwards — the day's other
  // campaigns were being fetched with their customer/rider/item joins and then
  // thrown away.
  const [detail, stamps, orders] = await Promise.all([
    getMenuDetailById(selected.menu_id),
    listSoldOutStamps(selected.menu_id),
    listAdminOrders({ meal_date: selected.meal_date, menu_id: selected.menu_id }),
  ]);

  // Stages are derived here, not on the client — otherwise the bar can disagree
  // with the rows it sits above.
  const stages = summarizeStages(orders);
  const perDish = ordersPerDish(orders);

  const pastCutoff = isPastCutoff(
    { meal_date: selected.meal_date, cutoff_time: selected.cutoff_time },
    now,
  );
  const state: DashCampaign["state"] =
    selected.cutoff_override === "closed"
      ? "held"
      : selected.cutoff_override === "open"
        ? "open"
        : pastCutoff
          ? "closed"
          : "open";

  const campaign: DashCampaign = {
    menuId: selected.menu_id,
    slug: selected.slug ?? null,
    mealDate: selected.meal_date,
    mealTypeLabel: formatMealLabel(selected.meal_type),
    cutoffLabel: formatTime12(selected.cutoff_time),
    state,
    // We don't record when the admin closed it, so the stamp is omitted rather
    // than invented; the row still names the cutoff it overrode.
    closedAtLabel: null,
    gross: grossOf(orders),
    stages,
  };

  const items: DashItem[] = (detail?.items ?? []).map((it) => ({
    id: it.id,
    name: it.dish.name,
    group: groupLabel(it.dish.category ?? ""),
    ordersToday: perDish[it.dish_id] ?? 0,
    soldOut: it.sold_out,
    soldOutAt: stamps[it.id] ?? null,
  }));

  return (
    <TodayDashboard
      slots={slots}
      campaign={campaign}
      items={items}
      dateLabel={longDate(selected.meal_date)}
    />
  );
}

/** "TODAY", "TOMORROW", or the weekday and date — "SAT 7 NOV". */
function dayTag(mealDate: string, today: string): string {
  if (mealDate === today) return "TODAY";
  const day = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  };
  const dt = day(mealDate);
  if (dt.getTime() - day(today).getTime() === 86_400_000) return "TOMORROW";
  return dt
    .toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
    .replace(",", "")
    .toUpperCase();
}
