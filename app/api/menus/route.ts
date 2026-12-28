import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import {
  createMenu,
  publishMenu,
  replaceMenuItemsAndCombos,
  updateMenuBasics,
  getMenuDetailById,
} from "@/lib/db/menus";
import { bustCaches } from "@/lib/revalidate";

const schema = z.object({
  id: z.string().uuid().optional(),
  meal_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  meal_type: z.enum(["lunch", "dinner", "festival"]),
  title: z.string().min(1).max(120),
  cutoff_time: z.string().regex(/^\d{2}:\d{2}$/),
  pickup_ready_at: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullable()
    .optional(),
  pickup_until: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullable()
    .optional(),
  items: z
    .array(
      z.object({
        dish_id: z.string().uuid(),
        price_override: z.number().nullable().optional(),
        stock_quantity: z.number().int().nonnegative().nullable().optional(),
        is_chef_special: z.boolean().optional(),
        sold_out: z.boolean().optional(),
      }),
    )
    .default([]),
  combos: z
    .array(
      z.object({
        label: z.string().min(1).max(200),
        price: z.number().nonnegative(),
        includes: z.array(z.string().uuid()).default([]),
      }),
    )
    .default([]),
  publish: z.boolean().optional(),
});

export async function POST(req: Request) {
  try {
    await requireGrant("items");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Bad input" }, { status: 400 });
  }
  const body = parsed.data;
  try {
    let menuId = body.id;
    if (menuId) {
      await updateMenuBasics(menuId, {
        title: body.title,
        cutoff_time: body.cutoff_time,
        meal_date: body.meal_date,
        meal_type: body.meal_type,
        pickup_ready_at: body.pickup_ready_at ?? null,
        pickup_until: body.pickup_until ?? null,
      });
      await replaceMenuItemsAndCombos(menuId, {
        items: body.items.map((i) => ({ dish_id: i.dish_id, price_override: i.price_override ?? null, stock_quantity: i.stock_quantity ?? null, is_chef_special: i.is_chef_special ?? false, sold_out: i.sold_out ?? false })),
        combos: body.combos.map((c) => ({ label: c.label, price: c.price, includes: c.includes })),
      });
    } else {
      const menu = await createMenu({
        meal_date: body.meal_date,
        meal_type: body.meal_type,
        title: body.title,
        cutoff_time: body.cutoff_time,
        pickup_ready_at: body.pickup_ready_at ?? null,
        pickup_until: body.pickup_until ?? null,
        items: body.items.map((i) => ({ dish_id: i.dish_id, price_override: i.price_override ?? null, stock_quantity: i.stock_quantity ?? null, is_chef_special: i.is_chef_special ?? false, sold_out: i.sold_out ?? false })),
        combos: body.combos.map((c) => ({ label: c.label, price: c.price, includes: c.includes })),
      });
      menuId = menu.id;
    }
    if (body.publish && menuId) {
      await publishMenu(menuId);
    }
    const menu = menuId ? await getMenuDetailById(menuId) : null;
    bustCaches();
    return NextResponse.json({ ok: true, menu });
  } catch (err) {
    console.error("save menu", err);
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
