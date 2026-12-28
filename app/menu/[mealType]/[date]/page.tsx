import Link from "next/link";
import { notFound } from "next/navigation";
import { getMenuDetailByMealDate, attachStockRemaining } from "@/lib/db/menus";
import { isPastCutoff } from "@/lib/cutoff";
import type { MealType } from "@/lib/db/types";
import { formatMealLabel } from "@/lib/format";
import { MenuView } from "./MenuView";

export const dynamic = "force-dynamic";

const VALID: Record<string, MealType> = {
  lunch: "lunch",
  dinner: "dinner",
  festival: "festival",
};

export default async function MenuPage({
  params,
}: {
  params: Promise<{ mealType: string; date: string }>;
}) {
  const { mealType: mealTypeParam, date } = await params;
  const mealType = VALID[mealTypeParam];
  if (!mealType) notFound();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) notFound();

  const menu = await getMenuDetailByMealDate(mealType, date);
  if (!menu) {
    return (
      <main className="mx-auto flex min-h-screen max-w-lg flex-col px-5 py-8">
        <Link href="/" className="text-sm text-brand-green underline-offset-4 hover:underline">
          ← Home
        </Link>
        <h1 className="mt-6 text-2xl font-semibold">Menu not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This {formatMealLabel(mealType).toLowerCase()} menu for {date} isn't live.
        </p>
      </main>
    );
  }
  const closed = isPastCutoff(menu);
  const menuWithStock = await attachStockRemaining(menu);
  return <MenuView menu={menuWithStock} closed={closed} />;
}
