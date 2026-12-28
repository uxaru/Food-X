import Link from "next/link";
import { Plus } from "lucide-react";
import { listDishes } from "@/lib/db/dishes";
import { listMenusForAdmin } from "@/lib/db/menus";
import { pageGuardGrant } from "../_guards";
import { MenuManager } from "./MenuManager";

export const dynamic = "force-dynamic";

export default async function AdminMenuPage() {
  await pageGuardGrant("items");
  const [dishes, menus] = await Promise.all([listDishes(false), listMenusForAdmin(30)]);
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Campaigns</h1>
          <p className="text-sm text-muted-foreground">
            Compose today&apos;s lunch, dinner, or a festival campaign. Clone a past
            one to save time.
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
      <MenuManager initialDishes={dishes} initialMenus={menus} />
    </div>
  );
}
