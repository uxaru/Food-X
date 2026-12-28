// Shared rider-assignment logic for the delivery kanban and the orders table,
// so both surfaces offer the exact same "assign / move to…" options and produce
// identical order patches.

// Column ids: special tokens for the non-rider hand-off targets, real rider ids
// for rider columns.
export const COL_UNASSIGNED = "__unassigned";
export const COL_PICKUP = "__pickup";
export const COL_PARTNER = "__partner";

type ColumnOrder = {
  delivery_method: string;
  rider_id: string | null;
};

/** Which column an order currently lives in. */
export function riderColumn(o: ColumnOrder): string {
  if (o.delivery_method === "pickup") return COL_PICKUP;
  if (o.delivery_method === "home_partner") return COL_PARTNER;
  if (!o.rider_id) return COL_UNASSIGNED;
  return o.rider_id;
}

/** The order patch that moves an order into `targetCol`. */
export function assignTargetPatch(targetCol: string): Record<string, unknown> {
  if (targetCol === COL_UNASSIGNED) {
    // No rider → it isn't out for delivery; send it back to the kitchen queue.
    return {
      delivery_method: "home_inhouse",
      rider_id: null,
      rider_override: true,
      delivery_status: "queued",
    };
  }
  if (targetCol === COL_PICKUP) {
    return { delivery_method: "pickup", rider_id: null, rider_override: true };
  }
  if (targetCol === COL_PARTNER) {
    return { delivery_method: "home_partner", rider_id: null, rider_override: true };
  }
  // Specific rider column.
  return { delivery_method: "home_inhouse", rider_id: targetCol, rider_override: true };
}

/**
 * Active riders ordered the way the assign dropdowns show them: on-duty riders
 * first, then alphabetical. Off-duty riders stay selectable — manual admin
 * assignment isn't gated by the daily availability flag.
 */
export function sortAssignableRiders<T extends { active: boolean; name: string; available_today: boolean }>(
  riders: T[],
): T[] {
  return riders
    .filter((r) => r.active)
    .sort((a, b) => {
      if (a.available_today !== b.available_today) return a.available_today ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}
