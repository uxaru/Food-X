import { listDishes } from "@/lib/db/dishes";
import { pageGuardGrant } from "../_guards";
import { DishesManager } from "./DishesManager";

export const dynamic = "force-dynamic";

export default async function DishesPage() {
  await pageGuardGrant("items");
  const dishes = await listDishes(true);
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Dish library</h1>
        <p className="text-sm text-muted-foreground">
          Reusable dishes used to compose daily menus. Archive the ones you don't serve any more.
        </p>
      </div>
      <DishesManager initial={dishes} />
    </div>
  );
}
