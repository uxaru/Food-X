import { supabaseAdmin } from "../supabase/server";
import { assignRiders, type AssignOrder } from "../assignRider";

/**
 * Re-run the auto-assigner for a single menu. Only that menu's orders and that
 * menu's available riders are considered, so auto-assigning one campaign never
 * touches the lunch/dinner/festival campaigns that share its date. Respects
 * sticky overrides. Returns the number of orders whose rider was changed.
 */
export async function runAutoAssign(menuId: string): Promise<number> {
  const sb = supabaseAdmin();
  const [{ data: orders }, { data: ridersAvail }, { data: customers }, { data: pins }] =
    await Promise.all([
      sb
        .from("orders")
        .select("id, customer_id, pincode, rider_id, rider_override")
        .eq("menu_id", menuId)
        .neq("delivery_status", "canceled"),
      sb.from("rider_day").select("rider_id").eq("menu_id", menuId),
      sb.from("customers").select("id, preferred_rider_id"),
      sb.from("pincode_fees").select("pincode, default_rider_id"),
    ]);

  let availableRiderIds = ((ridersAvail as { rider_id: string }[] | null) ?? []).map(
    (r) => r.rider_id,
  );
  // Fallback: if nobody is explicitly marked available for this menu, auto-assign
  // would otherwise do nothing. Use every active rider so the button still
  // works (admin can still toggle availability to narrow the pool).
  if (availableRiderIds.length === 0) {
    const { data: activeRiders } = await sb.from("riders").select("id").eq("active", true);
    availableRiderIds = ((activeRiders as { id: string }[] | null) ?? []).map((r) => r.id);
  }
  const customerPreferredRider = Object.fromEntries(
    ((customers as { id: string; preferred_rider_id: string | null }[] | null) ?? []).map((c) => [
      c.id,
      c.preferred_rider_id,
    ]),
  );
  const pincodeDefaultRider = Object.fromEntries(
    ((pins as { pincode: string; default_rider_id: string | null }[] | null) ?? []).map((p) => [
      p.pincode,
      p.default_rider_id,
    ]),
  );

  const input: AssignOrder[] = ((orders as Array<{
    id: string;
    customer_id: string;
    pincode: string | null;
    rider_id: string | null;
    rider_override: boolean;
  }> | null) ?? []).map((o) => ({
    id: o.id,
    customerId: o.customer_id,
    pincode: o.pincode,
    currentRiderId: o.rider_id,
    overrideSticky: o.rider_override,
  }));

  const assignments = assignRiders({
    orders: input,
    availableRiderIds,
    customerPreferredRider,
    pincodeDefaultRider,
  });

  let changed = 0;
  for (const a of assignments) {
    const original = input.find((o) => o.id === a.orderId);
    if (!original) continue;
    if (original.currentRiderId === a.riderId) continue;
    // Don't change sticky overrides (assignRiders already respects them, but double-check)
    if (original.overrideSticky) continue;
    const { error } = await sb
      .from("orders")
      .update({ rider_id: a.riderId })
      .eq("id", a.orderId);
    if (!error) changed++;
  }
  return changed;
}
