import { kitchenTotalsForMeal, type MenuOption } from "@/lib/db/ops";
import { listLiveCampaignSlots } from "@/lib/db/campaigns";
import { todayInTz } from "@/lib/db/riders";
import { CampaignTabs } from "../_dashboard/CampaignTabs";
import { pageGuardGrant } from "../_guards";
import { KitchenCampaignCard } from "./KitchenCampaignCard";

export const dynamic = "force-dynamic";

const NAVY = "#0F1929";

function shiftIsoDate(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export default async function KitchenPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ menu?: string }>;
}) {
  const searchParams = await searchParamsPromise;
  const session = await pageGuardGrant("kitchen");
  const canPrint = session.isFullAdmin || session.grants.includes("billing");
  const today = todayInTz();
  const tomorrow = shiftIsoDate(today, 1);

  // Only the meal slots for the tab strip — this page reads no money or count
  // fields, so the 60-day order+payment aggregation it used to run was entirely
  // discarded. `isLiveCampaign` (meal_date >= today) and the sort are both in SQL now.
  const live = await listLiveCampaignSlots();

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

  // Item × portion roll-up only for the campaign on screen — keeps the page
  // light even when the live set has many entries.
  const rows = selected
    ? await kitchenTotalsForMeal(selected.meal_date, undefined, selected.menu_id)
    : [];

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Kitchen</h1>
        <p className="text-sm text-muted-foreground">
          Batched portion counts for the cook — one card per live campaign.
        </p>
      </div>

      <CampaignTabs
        campaigns={activeCampaigns}
        selectedId={selected?.menu_id ?? null}
        today={today}
        tomorrow={tomorrow}
        hrefBase="/admin/kitchen"
        activeBg={NAVY}
      />

      {selected ? (
        <KitchenCampaignCard
          date={selected.meal_date}
          menuId={selected.menu_id}
          title={selected.title}
          mealType={selected.meal_type}
          cutoffTime={selected.cutoff_time}
          rows={rows}
          canPrint={canPrint}
        />
      ) : (
        <div className="rounded-3xl border border-dashed border-border bg-white p-10 text-center text-sm text-muted-foreground">
          <div className="text-base font-semibold text-foreground">No live campaigns</div>
          <p className="mt-1">
            Publish one in{" "}
            <a href="/admin/menu" className="font-medium text-foreground underline">
              Campaigns
            </a>{" "}
            so customers can place orders.
          </p>
        </div>
      )}
    </div>
  );
}
