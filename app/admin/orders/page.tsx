import Link from "next/link";
import { ArrowLeft, Plus } from "lucide-react";
import {
  getMostRecentOrderMealDate,
  listAdminOrders,
  listDatesWithOrders,
  listOrderMenus,
  paymentsByOrderId,
  paymentMethodsByOrderId,
} from "@/lib/db/ops";
import {
  isLiveCampaign,
  listCampaigns,
  listCampaignsForDate,
  type CampaignSummary,
} from "@/lib/db/campaigns";
import { getMenuDetailById } from "@/lib/db/menus";
import { listRidersForMenu, todayInTz } from "@/lib/db/riders";
import { pageGuardGrant } from "../_guards";
import { OrdersView } from "./OrdersView";
import { OrdersRoster } from "./OrdersRoster";
import type {
  DeliveryMethod,
  DeliveryStatus,
  MealType,
  PaymentStatus,
} from "@/lib/db/types";

export const dynamic = "force-dynamic";

export default async function AdminOrdersPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{
    date?: string;
    meal?: MealType | "all";
    menu?: string | "all";
    rider?: string;
    payment?: PaymentStatus | "all";
    delivery?: DeliveryStatus | "all";
    method?: DeliveryMethod | "all";
  }>;
}) {
  const searchParams = await searchParamsPromise;
  const session = await pageGuardGrant("billing");
  const selectedMenuId =
    searchParams.menu && searchParams.menu !== "all" ? searchParams.menu : undefined;

  // No campaign selected → three-section roster (live / pending payment / history).
  if (!selectedMenuId) {
    const all = await listCampaigns({ days: 60 });
    const now = new Date();
    const live: CampaignSummary[] = [];
    const pending: CampaignSummary[] = [];
    const settled: CampaignSummary[] = [];
    for (const c of all) {
      if (isLiveCampaign(c, now)) live.push(c);
      else if (c.is_settled || c.order_count === 0) settled.push(c);
      else pending.push(c);
    }
    // Live: nearest cutoff first (today/future ascending, past in-flight too).
    live.sort((a, b) => {
      if (a.meal_date !== b.meal_date) return a.meal_date.localeCompare(b.meal_date);
      return a.cutoff_time.localeCompare(b.cutoff_time);
    });
    return (
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Orders</h1>
            <p className="text-sm text-muted-foreground">
              Live, pending payment, then history.
            </p>
          </div>
          <Link
            href="/admin/new-order"
            aria-label="Create a new order on behalf of a customer"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-accent-lime px-4 py-2 text-sm font-semibold text-white shadow-sm ring-1 ring-accent-ink/10 transition hover:bg-accent-lime-dark active:scale-95"
          >
            <Plus className="h-4 w-4" strokeWidth={2.5} /> New order
          </Link>
        </div>
        <OrdersRoster
          live={live}
          pending={pending}
          settled={settled}
          isFullAdmin={session.isFullAdmin}
        />
      </div>
    );
  }

  // Drill-down for a specific campaign. The menu owns its meal_date, so default
  // the scope to that — falling back to most-recent-global only if the menu
  // can't be loaded. An explicit ?date= override still wins (back-compat).
  const menuDetail = await getMenuDetailById(selectedMenuId);
  const fallback =
    menuDetail?.meal_date ?? (await getMostRecentOrderMealDate()) ?? todayInTz();
  const date = searchParams.date || fallback;
  // Scoped by campaign (menu_id) alone, never by date. A campaign's date can be
  // moved after orders exist, and those orders keep the date they were placed
  // for — filtering on both showed only the orders on the new date (1 of 204).
  const filter = {
    meal_type: (searchParams.meal ?? "all") as MealType | "all",
    menu_id: selectedMenuId,
    payment_status: (searchParams.payment ?? "all") as PaymentStatus | "all",
    delivery_status: (searchParams.delivery ?? "all") as DeliveryStatus | "all",
    delivery_method: (searchParams.method ?? "all") as DeliveryMethod | "all",
    rider_id: searchParams.rider ?? "all",
  };
  const [orders, menus, riders, datesWithOrders, campaigns] = await Promise.all([
    listAdminOrders(filter),
    listOrderMenus(date),
    listRidersForMenu(selectedMenuId),
    listDatesWithOrders(5),
    // Same source as the campaign roster, so the header count and amount match
    // the list the admin just clicked from.
    listCampaigns({ days: 60 }),
  ]);
  const orderIds = orders.map((o) => o.id);
  const [collectedByOrderId, methodByOrderId] = await Promise.all([
    paymentsByOrderId(orderIds),
    paymentMethodsByOrderId(orderIds),
  ]);
  // Stitch on how the money arrived, so the payment-type chip can tell a door
  // UPI collection from a cash one. Both sit at payment_status 'received'.
  const rows = orders.map((o) => ({ ...o, collected_method: methodByOrderId[o.id] ?? null }));
  const campaign = campaigns.find((c) => c.menu_id === selectedMenuId);

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <Link
          href={`/admin/orders`}
          className="inline-flex items-center gap-1 text-sm text-brand-green"
        >
          <ArrowLeft className="h-4 w-4" /> All campaigns
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">
          {campaign?.title ?? "Orders"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {campaign
            ? `${campaign.meal_type} · ${campaign.meal_date} · ${campaign.order_count} orders`
            : "Live orders for the chosen day."}
        </p>
      </div>
      <OrdersView
        date={date}
        filter={filter}
        orders={rows}
        menus={menus}
        riders={riders}
        datesWithOrders={datesWithOrders}
        activeMenu={menuDetail}
        collectedByOrderId={collectedByOrderId}
        isFullAdmin={session.isFullAdmin}
      />
    </div>
  );
}
