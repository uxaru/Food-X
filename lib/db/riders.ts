import { formatInTimeZone } from "date-fns-tz";
import { TZ } from "../constants";
import { supabaseAdmin } from "../supabase/server";
import { warnOnce } from "../warnOnce";

export type Rider = {
  id: string;
  phone: string;
  name: string;
  active: boolean;
  created_at: string;
  /** May hand over pickup orders from the rider app (migration 0044). */
  can_pickup?: boolean;
  /** May handle partner (Porter etc.) orders from the rider app (migration 0044). */
  can_partner?: boolean;
};

export type RiderAccess = { can_pickup: boolean; can_partner: boolean };

/**
 * Pickup/partner permissions per rider id. Read separately from the rider row
 * so a database without migration 0044 still lists riders — everyone simply
 * has neither permission.
 */
export async function riderAccessMap(ids?: string[]): Promise<Map<string, RiderAccess>> {
  const out = new Map<string, RiderAccess>();
  let q = supabaseAdmin().from("riders").select("id, can_pickup, can_partner");
  if (ids) q = q.in("id", ids);
  const { data, error } = await q;
  if (error) {
    warnOnce("0044", "riders.can_pickup/can_partner unreadable — is migration 0044 applied?", error.message);
    return out;
  }
  for (const r of (data as ({ id: string } & RiderAccess)[] | null) ?? []) {
    out.set(r.id, { can_pickup: !!r.can_pickup, can_partner: !!r.can_partner });
  }
  return out;
}

export function todayInTz(now: Date = new Date()): string {
  return formatInTimeZone(now, TZ, "yyyy-MM-dd");
}

export async function listRiders(): Promise<Rider[]> {
  try {
    const { data } = await supabaseAdmin()
      .from("riders")
      .select("id, phone, name, active, created_at")
      .order("name");
    return (data as Rider[]) ?? [];
  } catch {
    return [];
  }
}

/**
 * Riders flagged available for ANY menu on `date`. Used by date-scoped surfaces
 * (admin dashboard, roster page, rider self-page) that have no single menu in
 * context. The delivery board uses {@link listRidersForMenu} instead.
 */
export async function listRidersWithAvailability(
  date: string = todayInTz(),
): Promise<(Rider & { available_today: boolean })[]> {
  try {
    const sb = supabaseAdmin();
    const [{ data: riders }, { data: avail }, access] = await Promise.all([
      sb.from("riders").select("id, phone, name, active, created_at").order("name"),
      sb.from("rider_day").select("rider_id").eq("date", date),
      riderAccessMap(),
    ]);
    const availSet = new Set((avail as { rider_id: string }[] | null)?.map((r) => r.rider_id) ?? []);
    return ((riders as Rider[] | null) ?? []).map((r) => ({
      ...r,
      can_pickup: access.get(r.id)?.can_pickup ?? false,
      can_partner: access.get(r.id)?.can_partner ?? false,
      available_today: availSet.has(r.id),
    }));
  } catch {
    return [];
  }
}

/**
 * Riders flagged available for one specific menu. `available_today` is true only
 * when the rider is marked on for THIS menu — availability no longer bleeds
 * across the lunch/dinner/festival campaigns that share a date.
 */
export async function listRidersForMenu(
  menuId: string,
): Promise<(Rider & { available_today: boolean })[]> {
  try {
    const sb = supabaseAdmin();
    const [{ data: riders }, { data: avail }] = await Promise.all([
      sb.from("riders").select("id, phone, name, active, created_at").order("name"),
      sb.from("rider_day").select("rider_id").eq("menu_id", menuId),
    ]);
    const availSet = new Set((avail as { rider_id: string }[] | null)?.map((r) => r.rider_id) ?? []);
    return ((riders as Rider[] | null) ?? []).map((r) => ({
      ...r,
      available_today: availSet.has(r.id),
    }));
  } catch {
    return [];
  }
}

export async function createRider(input: { name: string; phone: string }): Promise<Rider> {
  const { data, error } = await supabaseAdmin()
    .from("riders")
    .insert({ name: input.name, phone: input.phone, active: true })
    .select()
    .single();
  if (error) throw error;
  return data as Rider;
}

export async function updateRider(
  id: string,
  patch: { name?: string; phone?: string; active?: boolean; can_pickup?: boolean; can_partner?: boolean },
): Promise<void> {
  const { error } = await supabaseAdmin().from("riders").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteRider(id: string): Promise<void> {
  // Schema cascades: rider_day rows are deleted; orders.rider_id, customers.
  // preferred_rider_id, and pincode_fees.default_rider_id are all set NULL.
  const { error } = await supabaseAdmin().from("riders").delete().eq("id", id);
  if (error) throw error;
}

/**
 * Mark a rider available/off for a single menu. This is the precise, per-campaign
 * toggle the delivery board uses.
 */
export async function setRiderMenuAvailability(
  riderId: string,
  menuId: string,
  date: string,
  available: boolean,
): Promise<void> {
  const sb = supabaseAdmin();
  // Every write here is checked. A discarded error made a failed toggle look
  // like a success: the caller returned ok, the optimistic switch flipped on,
  // and the next refresh silently put it back to off.
  const { error } = available
    ? await sb
        .from("rider_day")
        .upsert({ rider_id: riderId, menu_id: menuId, date }, { onConflict: "rider_id,menu_id" })
    : await sb.from("rider_day").delete().eq("rider_id", riderId).eq("menu_id", menuId);
  if (error) throw error;
}

/**
 * Thrown when a date-scoped availability toggle has no menu to attach to.
 *
 * `rider_day.menu_id` is NOT NULL (migration 0022), so availability genuinely
 * cannot be stored for a date with no menus — there is no row to write. The
 * caller must surface this rather than reporting success.
 */
export class NoMenusForDateError extends Error {
  readonly date: string;
  constructor(date: string) {
    super(`No menu exists for ${date} yet — publish the day's menu before setting the roster.`);
    this.name = "NoMenusForDateError";
    this.date = date;
  }
}

/**
 * Mark a rider available/off for the whole DATE — i.e. every menu running that
 * day. Used by the date-scoped surfaces (roster page, rider self-page) that have
 * no single menu in context; the admin can still narrow a single menu afterwards
 * on the delivery board.
 *
 * Throws {@link NoMenusForDateError} when the date has no menus. This used to
 * return silently, which is what made the roster toggle "switch itself back
 * off": availability was unstorable, the route still answered ok, and the next
 * router.refresh() replaced the optimistic switch with the unchanged server
 * value. Failing loudly turns an invisible no-op into a fixable message.
 */
export async function setRiderAvailability(
  riderId: string,
  date: string,
  available: boolean,
): Promise<void> {
  const sb = supabaseAdmin();
  const { data: menus, error: menuErr } = await sb
    .from("menus")
    .select("id")
    .eq("meal_date", date);
  // A failed lookup previously read as "no menus", turning a transient database
  // error into the same silent no-op. It must not be mistaken for an empty day.
  if (menuErr) throw menuErr;
  const menuIds = ((menus as { id: string }[] | null) ?? []).map((m) => m.id);
  if (menuIds.length === 0) throw new NoMenusForDateError(date);
  const { error } = available
    ? await sb
        .from("rider_day")
        .upsert(
          menuIds.map((menu_id) => ({ rider_id: riderId, menu_id, date })),
          { onConflict: "rider_id,menu_id" },
        )
    : await sb.from("rider_day").delete().eq("rider_id", riderId).in("menu_id", menuIds);
  if (error) throw error;
}
