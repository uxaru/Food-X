import { formatInTimeZone } from "date-fns-tz";
import { chunkedIn } from "./chunkedIn";
import { warnOnce } from "../warnOnce";
import { nanoid } from "nanoid";
import { TZ } from "../constants";
import { isPastCutoff } from "../cutoff";
import { supabaseAdmin } from "../supabase/server";
import { defaultPodiDishes, orderPodisLast } from "../menu/podi";
import { listDishes } from "./dishes";
import type { CutoffOverride, Menu, MealType } from "./types";

function todayInTz(): string {
  return formatInTimeZone(new Date(), TZ, "yyyy-MM-dd");
}

export type MenuItemRow = {
  id: string;
  dish_id: string;
  price_override: number | null;
  /** Total units orderable for this dish across the campaign. null = unlimited. */
  stock_quantity: number | null;
  /**
   * Units still available right now = stock_quantity − non-cancelled ordered
   * quantity. null = unlimited. Only populated by `attachStockRemaining`; left
   * undefined on raw hydrates that don't need live availability.
   */
  remaining?: number | null;
  /** Admin manual "sold out" toggle — independent of stock_quantity. When true,
   *  customers can't order this dish even though the campaign is still open. */
  sold_out: boolean;
  sort_order: number;
  is_chef_special: boolean;
  dish: {
    id: string;
    name: string;
    description: string | null;
    default_price: number;
    icon: string | null;
    category: string;
  };
};

export type MenuComboRow = {
  id: string;
  label: string;
  price: number;
  includes: string[];
  sort_order: number;
};

export type MenuDetail = Menu & {
  items: MenuItemRow[];
  combos: MenuComboRow[];
};

const MENU_COLS =
  "id, meal_date, meal_type, title, cutoff_time, status, slug, cutoff_override, pickup_ready_at, pickup_until";

/**
 * Customer-facing live set: every published menu whose meal_date is today
 * or later. Yesterday's menus drop off; tomorrow's menus surface as soon as
 * they're published so customers can pre-order. Sorted nearest-first
 * (meal_date asc, then cutoff_time asc).
 */
export async function listLiveMenusForToday(): Promise<Menu[]> {
  try {
    const date = todayInTz();
    const { data, error } = await supabaseAdmin()
      .from("menus")
      .select(MENU_COLS)
      .eq("status", "published")
      .gte("meal_date", date)
      .order("meal_date", { ascending: true })
      .order("cutoff_time", { ascending: true });
    if (error) {
      console.error("listLiveMenusForToday", error);
      return [];
    }
    return (data as Menu[]) ?? [];
  } catch (err) {
    console.warn("listLiveMenusForToday skipped:", (err as Error).message);
    return [];
  }
}

/**
 * Admin-side variant: returns every published menu from today onwards. The
 * call-in / WhatsApp order form uses this so the manager can place orders
 * against future campaigns the moment they're published, not just today's.
 * Sorted ascending so the soonest cutoff appears first.
 */
export async function listLiveMenusForAdmin(): Promise<Menu[]> {
  try {
    const date = todayInTz();
    const { data, error } = await supabaseAdmin()
      .from("menus")
      .select(MENU_COLS)
      .eq("status", "published")
      .gte("meal_date", date)
      .order("meal_date", { ascending: true })
      .order("cutoff_time", { ascending: true });
    if (error) {
      console.error("listLiveMenusForAdmin", error);
      return [];
    }
    // Drop menus whose ordering window has closed — either manually
    // (cutoff_override = 'closed') or because the cutoff time has passed. The
    // call-in form should only offer menus still open to orders; to take a
    // genuine late order, reopen the menu (cutoff override → 'open') and it
    // reappears here.
    return ((data as Menu[]) ?? []).filter((m) => !isPastCutoff(m));
  } catch (err) {
    console.warn("listLiveMenusForAdmin skipped:", (err as Error).message);
    return [];
  }
}

/**
 * Hydrated version of listLiveMenusForToday: returns each live menu with its
 * items + combos joined in. Used by the home page so we can render category
 * → items inline without extra round-trips.
 */
export async function listLiveMenuDetailsForToday(): Promise<MenuDetail[]> {
  const menus = await listLiveMenusForToday();
  if (menus.length === 0) return [];
  return Promise.all(menus.map((m) => hydrateMenu(m)));
}

export async function listMenusForAdmin(limit = 50): Promise<Menu[]> {
  try {
    const { data, error } = await supabaseAdmin()
      .from("menus")
      .select(MENU_COLS)
      .order("meal_date", { ascending: false })
      .order("cutoff_time", { ascending: true })
      .limit(limit);
    if (error) return [];
    return (data as Menu[]) ?? [];
  } catch {
    return [];
  }
}

export async function getMenuDetailById(id: string): Promise<MenuDetail | null> {
  try {
    const sb = supabaseAdmin();
    const { data: menu } = await sb.from("menus").select(MENU_COLS).eq("id", id).maybeSingle();
    if (!menu) return null;
    return await hydrateMenu(menu as Menu);
  } catch {
    return null;
  }
}

export async function getMenuDetailByMealDate(
  mealType: MealType,
  date: string,
): Promise<MenuDetail | null> {
  try {
    const sb = supabaseAdmin();
    // Multiple published menus may share a (type, date) now — pick the most recent.
    const { data } = await sb
      .from("menus")
      .select(MENU_COLS)
      .eq("meal_type", mealType)
      .eq("meal_date", date)
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .limit(1);
    const menu = (data as Menu[] | null)?.[0];
    if (!menu) return null;
    return await hydrateMenu(menu);
  } catch {
    return null;
  }
}

export async function getMenuDetailBySlug(slug: string): Promise<MenuDetail | null> {
  try {
    const sb = supabaseAdmin();
    const { data: menu } = await sb.from("menus").select(MENU_COLS).eq("slug", slug).maybeSingle();
    if (!menu) return null;
    return await hydrateMenu(menu as Menu);
  } catch {
    return null;
  }
}

async function hydrateMenu(menu: Menu): Promise<MenuDetail> {
  const sb = supabaseAdmin();
  const [{ data: items }, { data: combos }] = await Promise.all([
    sb
      .from("menu_items")
      .select(
        "id, dish_id, price_override, stock_quantity, sold_out, sort_order, is_chef_special, dish:dishes(id, name, description, default_price, icon, category)",
      )
      .eq("menu_id", menu.id)
      .order("sort_order"),
    sb
      .from("menu_combos")
      .select("id, label, price, includes, sort_order")
      .eq("menu_id", menu.id)
      .order("sort_order"),
  ]);
  return {
    ...menu,
    // Idli, Sambar and Rasam podi always close the menu, whatever order the
    // campaign was saved in — see lib/menu/podi.ts.
    items: orderPodisLast((items as MenuItemRow[] | null) ?? [], (it) => it.dish?.name),
    combos: ((combos as MenuComboRow[] | null) ?? []) as MenuComboRow[],
  };
}

// ── Stock / availability ─────────────────────────────────────────────────────

/**
 * Sum of non-cancelled ordered quantity per dish for a menu. Combos are
 * excluded — stock is tracked per individual dish (order_items.dish_id), and a
 * combo line carries combo_id, not dish_id. Returns dish_id → units consumed.
 */
export async function getMenuConsumption(menuId: string): Promise<Record<string, number>> {
  const sb = supabaseAdmin();
  const { data: orderRows } = await sb
    .from("orders")
    .select("id")
    .eq("menu_id", menuId)
    .neq("delivery_status", "canceled");
  const orderIds = (orderRows ?? []).map((o) => (o as { id: string }).id);
  if (orderIds.length === 0) return {};
  const itemRows = await chunkedIn<{ dish_id: string | null; quantity: number }>(
    orderIds,
    (batch) =>
      sb.from("order_items").select("dish_id, quantity").in("order_id", batch).not("dish_id", "is", null),
    "getMenuConsumption",
  );
  const consumed: Record<string, number> = {};
  for (const row of itemRows) {
    if (!row.dish_id) continue;
    consumed[row.dish_id] = (consumed[row.dish_id] ?? 0) + Number(row.quantity);
  }
  return consumed;
}

/**
 * {@link getMenuConsumption} for several menus at once — `menu_id → dish_id →
 * units`. Two queries total regardless of how many menus are asked for.
 */
async function getMenuConsumptionBatch(
  menuIds: string[],
): Promise<Record<string, Record<string, number>>> {
  const out: Record<string, Record<string, number>> = {};
  for (const id of menuIds) out[id] = {};
  if (menuIds.length === 0) return out;

  const sb = supabaseAdmin();
  const { data: orderRows } = await sb
    .from("orders")
    .select("id, menu_id")
    .in("menu_id", menuIds)
    .neq("delivery_status", "canceled");
  const orders = (orderRows as { id: string; menu_id: string }[] | null) ?? [];
  if (orders.length === 0) return out;

  const menuOf = new Map(orders.map((o) => [o.id, o.menu_id]));
  const itemRows = await chunkedIn<{ order_id: string; dish_id: string | null; quantity: number }>(
    orders.map((o) => o.id),
    (batch) =>
      sb
        .from("order_items")
        .select("order_id, dish_id, quantity")
        .in("order_id", batch)
        .not("dish_id", "is", null),
    "getMenuConsumptionBatch",
  );
  for (const row of itemRows) {
    const menuId = menuOf.get(row.order_id);
    if (!menuId || !row.dish_id) continue;
    const bucket = out[menuId];
    bucket[row.dish_id] = (bucket[row.dish_id] ?? 0) + Number(row.quantity);
  }
  return out;
}

/**
 * Every live menu, hydrated with items + combos + live stock, in a FIXED number
 * of queries.
 *
 * The call-in form used to build this as `menus.map(getMenuDetailById)` followed
 * by a per-menu `attachStockRemaining`, i.e. 5+ round-trips per live campaign —
 * and `getMenuDetailById` re-fetched each menu row that had just been listed.
 * Same output, 4 queries instead of 5N+1.
 */
export async function listLiveMenuDetailsForAdmin(): Promise<MenuDetail[]> {
  const menus = await listLiveMenusForAdmin();
  if (menus.length === 0) return [];

  const sb = supabaseAdmin();
  const ids = menus.map((m) => m.id);
  const [{ data: items }, { data: combos }, consumption] = await Promise.all([
    sb
      .from("menu_items")
      .select(
        "menu_id, id, dish_id, price_override, stock_quantity, sold_out, sort_order, is_chef_special, dish:dishes(id, name, description, default_price, icon, category)",
      )
      .in("menu_id", ids)
      .order("sort_order"),
    sb
      .from("menu_combos")
      .select("menu_id, id, label, price, includes, sort_order")
      .in("menu_id", ids)
      .order("sort_order"),
    getMenuConsumptionBatch(ids),
  ]);

  const itemsBy = groupBy((items as (MenuItemRow & { menu_id: string })[] | null) ?? []);
  const combosBy = groupBy((combos as (MenuComboRow & { menu_id: string })[] | null) ?? []);

  return menus.map((menu) => {
    const consumed = consumption[menu.id] ?? {};
    return {
      ...menu,
      combos: combosBy.get(menu.id) ?? [],
      items: orderPodisLast(itemsBy.get(menu.id) ?? [], (it) => it.dish?.name).map((it) => ({
        ...it,
        remaining:
          it.stock_quantity == null
            ? null
            : Math.max(0, it.stock_quantity - (consumed[it.dish_id] ?? 0)),
      })),
    };
  });
}

function groupBy<T extends { menu_id: string }>(rows: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const list = out.get(r.menu_id);
    if (list) list.push(r);
    else out.set(r.menu_id, [r]);
  }
  return out;
}

/**
 * Enrich a menu's items with live `remaining` availability. Items with a null
 * stock_quantity stay unlimited (remaining = null); capped items get
 * remaining = max(0, stock_quantity − consumed).
 */
export async function attachStockRemaining(menu: MenuDetail): Promise<MenuDetail> {
  const consumed = await getMenuConsumption(menu.id);
  return {
    ...menu,
    items: menu.items.map((it) => ({
      ...it,
      remaining:
        it.stock_quantity == null
          ? null
          : Math.max(0, it.stock_quantity - (consumed[it.dish_id] ?? 0)),
    })),
  };
}

// ── Authoring ───────────────────────────────────────────────────────────────

export type ComposeMenuInput = {
  meal_date: string;
  meal_type: MealType;
  title: string;
  cutoff_time: string; // "HH:MM"
  /** Optional pickup window (admin-set per campaign). "HH:MM". */
  pickup_ready_at?: string | null;
  pickup_until?: string | null;
  items: {
    dish_id: string;
    price_override?: number | null;
    stock_quantity?: number | null;
    sold_out?: boolean;
    sort_order?: number;
    is_chef_special?: boolean;
  }[];
  combos: { label: string; price: number; includes: string[]; sort_order?: number }[];
};

export async function createMenu(input: ComposeMenuInput): Promise<Menu> {
  const sb = supabaseAdmin();
  const slug = makeSlug(input.meal_type, input.meal_date);
  const { data: menu, error } = await sb
    .from("menus")
    .insert({
      meal_date: input.meal_date,
      meal_type: input.meal_type,
      title: input.title,
      cutoff_time: input.cutoff_time,
      pickup_ready_at: input.pickup_ready_at ?? null,
      pickup_until: input.pickup_until ?? null,
      status: "draft",
      slug,
    })
    .select(MENU_COLS)
    .single();
  if (error || !menu) throw error ?? new Error("menu insert failed");

  // Every campaign carries the three default podis, whichever route created it
  // (the admin form, the API or a clone). Any already on the menu are left alone.
  const have = new Set(input.items.map((it) => it.dish_id));
  const extra = defaultPodiDishes(await listDishes(), (d) => d.name).filter((d) => !have.has(d.id));
  const items: ComposeMenuInput["items"] = [
    ...input.items,
    ...extra.map((d, i) => ({
      dish_id: d.id,
      sort_order: input.items.length + i,
    })),
  ];

  if (items.length) {
    const rows = items.map((it, i) => ({
      menu_id: menu.id,
      dish_id: it.dish_id,
      price_override: it.price_override ?? null,
      stock_quantity: it.stock_quantity ?? null,
      sold_out: it.sold_out ?? false,
      sort_order: it.sort_order ?? i,
      is_chef_special: it.is_chef_special ?? false,
    }));
    await sb.from("menu_items").insert(rows);
  }
  if (input.combos.length) {
    const rows = input.combos.map((c, i) => ({
      menu_id: menu.id,
      label: c.label,
      price: c.price,
      includes: c.includes,
      sort_order: c.sort_order ?? i,
    }));
    await sb.from("menu_combos").insert(rows);
  }
  return menu as Menu;
}

export async function updateMenuBasics(
  id: string,
  input: {
    title?: string;
    cutoff_time?: string;
    meal_date?: string;
    meal_type?: MealType;
    pickup_ready_at?: string | null;
    pickup_until?: string | null;
  },
) {
  const sb = supabaseAdmin();
  const patch: Record<string, unknown> = { ...input };
  // Only regenerate the slug when meal_type or meal_date actually moves. The
  // edit form re-sends every field on every save, so without this guard the
  // slug (and the public /l/<slug> link) would rotate on every edit even
  // when nothing scheduling-related changed.
  if (input.meal_type !== undefined || input.meal_date !== undefined) {
    const menuRow = await sb.from("menus").select("meal_date, meal_type").eq("id", id).maybeSingle();
    if (menuRow.data) {
      const currentType = menuRow.data.meal_type as MealType;
      const currentDate = menuRow.data.meal_date as string;
      const nextType = input.meal_type ?? currentType;
      const nextDate = input.meal_date ?? currentDate;
      if (nextType !== currentType || nextDate !== currentDate) {
        patch.slug = makeSlug(nextType, nextDate);
      }
    }
  }
  const { error } = await sb.from("menus").update(patch).eq("id", id);
  if (error) throw error;
}

export async function replaceMenuItemsAndCombos(
  id: string,
  input: Pick<ComposeMenuInput, "items" | "combos">,
) {
  const sb = supabaseAdmin();
  await sb.from("menu_items").delete().eq("menu_id", id);
  await sb.from("menu_combos").delete().eq("menu_id", id);
  if (input.items.length) {
    await sb.from("menu_items").insert(
      input.items.map((it, i) => ({
        menu_id: id,
        dish_id: it.dish_id,
        price_override: it.price_override ?? null,
        stock_quantity: it.stock_quantity ?? null,
        sold_out: it.sold_out ?? false,
        sort_order: it.sort_order ?? i,
        is_chef_special: it.is_chef_special ?? false,
      })),
    );
  }
  if (input.combos.length) {
    await sb.from("menu_combos").insert(
      input.combos.map((c, i) => ({
        menu_id: id,
        label: c.label,
        price: c.price,
        includes: c.includes,
        sort_order: c.sort_order ?? i,
      })),
    );
  }
}

export async function publishMenu(id: string) {
  const { error } = await supabaseAdmin().from("menus").update({ status: "published" }).eq("id", id);
  if (error) throw error;
}

export async function unpublishMenu(id: string) {
  const { error } = await supabaseAdmin().from("menus").update({ status: "draft" }).eq("id", id);
  if (error) throw error;
}

export async function deleteMenu(id: string): Promise<{ ok: boolean; error?: string }> {
  const sb = supabaseAdmin();
  // Block delete if any order references this menu — orders.menu_id is ON DELETE RESTRICT
  // so the FK would reject anyway, but checking first lets us return a friendly message.
  const { count } = await sb
    .from("orders")
    .select("id", { count: "exact", head: true })
    .eq("menu_id", id);
  if ((count ?? 0) > 0) {
    return {
      ok: false,
      error: `Can't delete — ${count} order${count === 1 ? "" : "s"} already reference this menu. Unpublish it instead so customers can't see it.`,
    };
  }
  // menu_items and menu_combos cascade on menu delete (per schema), so this is enough.
  const { error } = await sb.from("menus").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function cloneMenu(
  sourceId: string,
  target: { meal_date: string; meal_type: MealType; title?: string; cutoff_time?: string },
): Promise<Menu> {
  const source = await getMenuDetailById(sourceId);
  if (!source) throw new Error("Source menu not found");
  return createMenu({
    meal_date: target.meal_date,
    meal_type: target.meal_type,
    title: target.title ?? source.title,
    cutoff_time: target.cutoff_time ?? source.cutoff_time.slice(0, 5),
    items: source.items.map((it) => ({
      dish_id: it.dish_id,
      price_override: it.price_override,
      stock_quantity: it.stock_quantity,
      sort_order: it.sort_order,
      is_chef_special: it.is_chef_special,
    })),
    combos: source.combos.map((c) => ({
      label: c.label,
      price: c.price,
      includes: c.includes,
      sort_order: c.sort_order,
    })),
  });
}

function makeSlug(mealType: MealType, date: string): string {
  // e.g. "lunch-2026-04-24-ab12cd"; suffix keeps slugs unique across edits/clones
  return `${mealType}-${date}-${nanoid(6).toLowerCase()}`;
}

export function effectiveItemPrice(item: MenuItemRow): number {
  return Number(item.price_override ?? item.dish.default_price);
}

export async function setMenuCutoffOverride(
  menuId: string,
  override: CutoffOverride,
): Promise<void> {
  const { error } = await supabaseAdmin()
    .from("menus")
    .update({ cutoff_override: override })
    .eq("id", menuId);
  if (error) throw error;
}

/**
 * Manually mark a single menu item sold-out (or back available) during live
 * service — stops customers ordering that one dish without closing the whole
 * campaign. Single-row update, so it never touches the rest of the menu.
 */
export async function setMenuItemSoldOut(itemId: string, soldOut: boolean): Promise<void> {
  const sb = supabaseAdmin();
  // Stamp when it was stopped, clear it when restored — a dish that comes back
  // must not keep showing a stale "Stopped 06:40 AM". Falls back to a plain
  // toggle where 0029 has not been applied, so stopping a dish never breaks
  // just because the column is missing.
  const { error } = await sb
    .from("menu_items")
    .update({ sold_out: soldOut, sold_out_at: soldOut ? new Date().toISOString() : null })
    .eq("id", itemId);
  if (!error) return;
  warnOnce("0029", "sold_out_at write failed (has 0029 been applied?):", error.message);
  const { error: plain } = await sb
    .from("menu_items")
    .update({ sold_out: soldOut })
    .eq("id", itemId);
  if (plain) throw plain;
}

/**
 * When each stopped dish on this menu was stopped. Separate from the menu
 * detail query so a missing 0029 degrades to "no timestamps" instead of
 * breaking the customer-facing menu, which shares that select.
 */
export async function listSoldOutStamps(menuId: string): Promise<Record<string, string>> {
  try {
    const { data, error } = await supabaseAdmin()
      .from("menu_items")
      .select("id, sold_out_at")
      .eq("menu_id", menuId)
      .not("sold_out_at", "is", null);
    if (error) {
      warnOnce("0029-read", "sold_out_at read failed (has 0029 been applied?):", error.message);
      return {};
    }
    const out: Record<string, string> = {};
    for (const r of ((data as { id: string; sold_out_at: string }[] | null) ?? [])) {
      out[r.id] = r.sold_out_at;
    }
    return out;
  } catch {
    return {};
  }
}

/** Put every stopped dish on this menu back on sale in one write. */
export async function restoreAllMenuItems(menuId: string): Promise<number> {
  const sb = supabaseAdmin();
  const { data, error } = await sb
    .from("menu_items")
    .update({ sold_out: false, sold_out_at: null })
    .eq("menu_id", menuId)
    .eq("sold_out", true)
    .select("id");
  if (!error) return ((data as { id: string }[] | null) ?? []).length;
  const { data: plain, error: plainErr } = await sb
    .from("menu_items")
    .update({ sold_out: false })
    .eq("menu_id", menuId)
    .eq("sold_out", true)
    .select("id");
  if (plainErr) throw plainErr;
  return ((plain as { id: string }[] | null) ?? []).length;
}
