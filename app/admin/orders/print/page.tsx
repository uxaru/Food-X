import { listAdminOrders, listPrintedOrderIds } from "@/lib/db/ops";
import { pageGuardGrant } from "../../_guards";
import { ThermalPrintView } from "./ThermalPrintView";
import type { MealType } from "@/lib/db/types";

export const dynamic = "force-dynamic";

export default async function AdminOrdersPrintPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{
    date?: string;
    meal?: MealType;
    menu?: string;
    rider?: string;
    /** "pickup" → only pickup. "home" → only home delivery (in-house + partner).
     *  Specific delivery_method values still work for back-compat. */
    method?: string;
    /** Single-order print: scope to this order id only. Wins over the rider /
     *  method / menu filters when present. */
    id?: string;
    /** Multi-order print: comma-separated order ids (the ticked rows). Wins
     *  over rider / method / menu filters when present. */
    ids?: string;
    /** "admin" → only admin-placed orders (the Admin Orders tab). */
    source?: string;
    /** "unprinted" → only bills that have never come off the printer, for
     *  finishing a run after the roll ran out. */
    only?: string;
  }>;
}) {
  const searchParams = await searchParamsPromise;
  await pageGuardGrant("billing");
  const date = searchParams.date;
  if (!date) return <EmptyState reason="Missing date" />;

  const idSet = searchParams.ids
    ? new Set(searchParams.ids.split(",").map((s) => s.trim()).filter(Boolean))
    : null;

  const [orders, printedIds] = await Promise.all([
    listAdminOrders({
    // A campaign is identified by menu_id; its orders can carry an older
    // meal_date if the campaign was moved, so the date must not narrow it.
    ...(searchParams.menu ? {} : { meal_date: date }),
    meal_type: (searchParams.meal ?? "all") as MealType | "all",
    menu_id: (searchParams.menu ?? "all") as string | "all",
    // When printing a specific selection, ignore the rider filter so every
    // ticked order is found regardless of which rider view is active.
    rider_id: idSet ? "all" : (searchParams.rider ?? "all"),
      delivery_status: "all",
    }),
    listPrintedOrderIds(date),
  ]);

  // Back link → the campaign's order list the print was launched from, keeping
  // the menu / date / rider scope so the manager lands on the same filtered view.
  const backParams = new URLSearchParams();
  if (searchParams.menu) backParams.set("menu", searchParams.menu);
  if (date) backParams.set("date", date);
  if (searchParams.meal) backParams.set("meal", searchParams.meal);
  if (searchParams.rider && searchParams.rider !== "all") {
    backParams.set("rider", searchParams.rider);
  }
  const backHref = `/admin/orders${backParams.toString() ? `?${backParams.toString()}` : ""}`;

  const method = searchParams.method;
  const onlyId = searchParams.id;
  const onlySource = searchParams.source;
  const onlyUnprinted = searchParams.only === "unprinted";
  const printable = orders.filter((o) => {
    if (onlyUnprinted && printedIds.has(o.id)) return false;
    if (idSet) return idSet.has(o.id);
    if (onlyId) return o.id === onlyId;
    if (o.delivery_status === "canceled") return false;
    if (onlySource === "admin") return o.source === "admin";
    if (method === "pickup") return o.delivery_method === "pickup";
    if (method === "home") return o.delivery_method !== "pickup";
    if (method === "home_inhouse" || method === "home_partner") {
      return o.delivery_method === method;
    }
    return true;
  });

  return (
    <ThermalPrintView
      orders={printable}
      date={date}
      backHref={backHref}
      printedIds={[...printedIds]}
    />
  );
}

function EmptyState({ reason }: { reason: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-8 text-sm text-muted-foreground">
      {reason}
    </div>
  );
}
