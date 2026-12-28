import { listAdminOrders, type MenuOption } from "@/lib/db/ops";
import { isLiveCampaign, listCampaigns } from "@/lib/db/campaigns";
import {
  ALL_TIME,
  listRecentSettlements,
  listDaySettlements,
  listSettlementOverview,
} from "@/lib/db/handovers";
import { listRidersForMenu, todayInTz } from "@/lib/db/riders";
import { CampaignTabs } from "../_dashboard/CampaignTabs";
import { pageGuardGrant } from "../_guards";
import { DeliveryManager } from "./DeliveryManager";

export const dynamic = "force-dynamic";

function shiftIsoDate(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export default async function DeliveryPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ menu?: string; tab?: string; date?: string }>;
}) {
  const searchParams = await searchParamsPromise;
  await pageGuardGrant("delivery");
  const today = todayInTz();
  const tomorrow = shiftIsoDate(today, 1);
  const tab = searchParams.tab === "payment" ? "payment" : "delivery";
  // Payment is day-wise and independent of the campaign the board is showing.
  // `?date=all` is the every-day-combined view behind the ALL TIME chip.
  const payDate =
    searchParams.date === ALL_TIME
      ? ALL_TIME
      : /^\d{4}-\d{2}-\d{2}$/.test(searchParams.date ?? "")
        ? (searchParams.date as string)
        : today;

  const all = await listCampaigns({ days: 60 });
  const now = new Date();
  const live = all
    .filter((c) => isLiveCampaign(c, now))
    .sort((a, b) => {
      if (a.meal_date !== b.meal_date) return a.meal_date.localeCompare(b.meal_date);
      return a.cutoff_time.localeCompare(b.cutoff_time);
    });

  const activeCampaigns: MenuOption[] = live.map((c) => ({
    id: c.menu_id,
    meal_date: c.meal_date,
    meal_type: c.meal_type,
    title: c.title,
    status: c.status,
    cutoff_time: c.cutoff_time,
    cutoff_override: c.cutoff_override,
  }));

  const selected = live.find((c) => c.menu_id === searchParams.menu) ?? live[0] ?? null;

  const [orders, riders, recent, pickedDay, summary] = await Promise.all([
    selected
      ? listAdminOrders({ meal_date: selected.meal_date, menu_id: selected.menu_id })
      : Promise.resolve([]),
    selected ? listRidersForMenu(selected.menu_id) : Promise.resolve([]),
    // Always fetched: the summary card needs it when it is the open view, and
    // the strip's summary chip shows its total on every other view.
    listRecentSettlements(),
    payDate === ALL_TIME ? Promise.resolve(null) : listDaySettlements(payDate),
    listSettlementOverview(),
  ]);

  const day = pickedDay ?? recent;
  const summaryDue = recent.riders.reduce((s, r) => s + r.pending, 0);
  const initialDue = day.riders.reduce((s, r) => s + r.pending, 0);
  const selectedMenu = activeCampaigns.find((c) => c.id === selected?.menu_id) ?? null;

  return (
    <DeliveryManager
      tab={tab}
      today={today}
      day={day}
      summaryDue={summaryDue}
      overall={summary.overall}
      duesByDate={summary.duesByDate}
      cashByDate={summary.cashByDate}
      initialDue={initialDue}
      campaignTabs={
        <CampaignTabs
          campaigns={activeCampaigns}
          selectedId={selected?.menu_id ?? null}
          today={today}
          tomorrow={tomorrow}
          hrefBase="/admin/delivery"
          activeBg="#141A17"
        />
      }
      board={
        selected
          ? {
              date: selected.meal_date,
              menuId: selected.menu_id,
              orders,
              riders,
              selectedMenu,
            }
          : null
      }
    />
  );
}
