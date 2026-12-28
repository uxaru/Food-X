/**
 * Derivations for the Today dashboard (Live Command Center).
 *
 * The old screen showed seven overlapping "n / 66" counters. This replaces them
 * with five stages that every order belongs to exactly one of, so the stacked
 * bar and the rows can never disagree with the order count.
 */
import type { OrderRow } from "@/lib/db/ops";

export type StageKey =
  | "inKitchen"
  | "pickupQueue"
  | "withPartner"
  | "withRider"
  | "delivered";

export type Stages = Record<StageKey, number> & {
  total: number;
  /** Oldest still-waiting pickup order, ISO — drives the amber note. */
  pickupOldest: string | null;
};

/**
 * Which single stage an order is in. Order matters: the checks are a ladder, so
 * every order matches exactly one arm and none can be double-counted.
 *
 * Cancelled orders belong to no stage and are excluded from the total.
 */
export function stageOf(o: OrderRow): StageKey | null {
  if (o.delivery_status === "canceled") return null;
  if (o.delivery_status === "delivered") return "delivered";
  if (o.delivery_method === "pickup") return "pickupQueue";
  if (o.delivery_method === "home_partner") return "withPartner";
  if (o.rider_id) return "withRider";
  return "inKitchen";
}

export function summarizeStages(orders: OrderRow[]): Stages {
  const s: Stages = {
    inKitchen: 0,
    pickupQueue: 0,
    withPartner: 0,
    withRider: 0,
    delivered: 0,
    total: 0,
    pickupOldest: null,
  };
  for (const o of orders) {
    const key = stageOf(o);
    if (!key) continue;
    s[key] += 1;
    s.total += 1;
    if (key === "pickupQueue") {
      // No packed-at timestamp exists, so this is when the order was placed —
      // the closest honest proxy for how long the food has been waiting.
      if (!s.pickupOldest || o.created_at < s.pickupOldest) s.pickupOldest = o.created_at;
    }
  }
  return s;
}

/**
 * How many live orders already contain each dish. This is the number the admin
 * needs at the moment they stop a dish — it is the difference between a menu
 * edit and a kitchen problem.
 *
 * Keyed by dish_id, since a menu item references a dish.
 */
export function ordersPerDish(orders: OrderRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const o of orders) {
    if (o.delivery_status === "canceled") continue;
    // An order containing the same dish on two lines still counts once.
    const seen = new Set<string>();
    for (const it of o.items) {
      if (!it.dish_id || seen.has(it.dish_id)) continue;
      seen.add(it.dish_id);
      out[it.dish_id] = (out[it.dish_id] ?? 0) + 1;
    }
  }
  return out;
}

/** Gross for the campaign — cancelled orders excluded. */
export function grossOf(orders: OrderRow[]): number {
  return orders
    .filter((o) => o.delivery_status !== "canceled")
    .reduce((s, o) => s + Number(o.total), 0);
}
