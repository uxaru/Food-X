export type MealType = "lunch" | "dinner" | "festival";
export type MenuStatus = "draft" | "published";
export type CutoffOverride = "auto" | "closed" | "open";
export type PaymentStatus =
  | "pending"
  | "paid"
  | "cod"
  | "weekly"
  | "monthly"
  /** Rider has collected cash from the customer; sitting with the rider until handover. */
  | "received"
  /** Admin has reconciled cash handover from the rider — fully settled. */
  | "handover";
export type PaymentTerm = "cod" | "weekly" | "prepaid" | "monthly";

/**
 * Is this order billed on the customer's weekly/monthly tab?
 *
 * A tab order is settled by admin when the cycle closes, never at the door and
 * never by a bulk status change — letting either happen is what repeatedly wiped
 * monthly tabs to zero. Shared so the rider paths and the admin bulk paths test
 * the same condition rather than each carrying their own idea of it.
 */
export function isTabOrder(status: PaymentStatus): boolean {
  return status === "weekly" || status === "monthly";
}
export type DeliveryStatus = "queued" | "out" | "delivered" | "canceled";
export type DeliveryMethod = "pickup" | "home_inhouse" | "home_partner";
export type CancelReason = "customer" | "stockout" | "address" | "other";
export const CANCEL_REASONS: { value: CancelReason; label: string }[] = [
  { value: "customer", label: "Customer asked" },
  { value: "stockout", label: "Out of stock" },
  { value: "address", label: "Address issue" },
  { value: "other", label: "Other" },
];
/** What the rider reports at the door when marking a stop delivered. */
export type DeliveryPaymentMode =
  | "cash"
  | "gpay_paid"
  | "gpay_later"
  | "weekly"
  | "monthly";
export type OrderSource = "customer" | "admin";
export type DishCategory =
  | "dinner"
  | "lunch"
  | "pickle_podi"
  | "sweet_savory"
  | "other";

export type Menu = {
  id: string;
  meal_date: string;
  meal_type: MealType;
  title: string;
  cutoff_time: string;
  status: MenuStatus;
  slug: string;
  cutoff_override: CutoffOverride;
  pickup_ready_at: string | null;
  pickup_until: string | null;
};

export type Dish = {
  id: string;
  name: string;
  description: string | null;
  default_price: number;
  icon: string | null;
  category: DishCategory;
  archived: boolean;
};

export type Customer = {
  id: string;
  phone: string;
  name: string | null;
  default_address: string | null;
  default_pincode: string | null;
  payment_term: PaymentTerm;
  delivery_fee_override: number | null;
  preferred_rider_id: string | null;
  notes: string | null;
  created_at: string;
};
