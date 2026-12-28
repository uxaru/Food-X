import { DEFAULT_DELIVERY_FEE } from "./constants";
import { type LatLng } from "./distance";

export type FeeInputs = {
  customerOverride?: number | null;
  pincodeFees: Record<string, number>;
  pincode: string | null | undefined;
};

/** Priority: customer override → pincode table → free (₹0). A pincode that
 *  isn't in the table is not charged shipping. */
export function resolveDeliveryFee({
  customerOverride,
  pincodeFees,
  pincode,
}: FeeInputs): number {
  if (customerOverride != null) return customerOverride;
  if (pincode && pincodeFees[pincode] != null) return pincodeFees[pincode];
  return DEFAULT_DELIVERY_FEE;
}

export type ResolvedFee = {
  /** Final amount the customer is billed. */
  amount: number;
  /** Where the fee came from — drives UI hints + admin order tagging.
   *  "unset" = no configured pincode fee (delivered free for now; admin adds
   *  the shipping charge after the order if the area needs one). */
  source: "override" | "pincode" | "distance" | "partner" | "unset";
  /** Distance from store, when the calculation involved geography. */
  distanceKm?: number;
  /**
   * Whether Food X's own rider should handle this delivery. False
   * when the destination is far enough that we hand off to a partner
   * (Porter etc.) — admin-side, the order is tagged 'home_partner'.
   */
  handledByInhouseRider: boolean;
};

export type ResolveFeeWithGeoInputs = {
  customerOverride?: number | null;
  pincodeFees: Record<string, number>;
  pincode: string | null | undefined;
  /** Customer's address coordinates, if geocoded. */
  destination?: LatLng | null;
  /**
   * Store coordinates + delivery-fee config. The numeric overrides matter
   * on the client: env vars without `NEXT_PUBLIC_` aren't exposed to client
   * bundles, so without these the function would silently fall back to the
   * `lib/constants.ts` defaults (40 / 15 / 10 / 150) on the cart preview
   * even when admin has tuned the values via `.env.local`.
   */
  store: LatLng & {
    perKmFee?: number;
    maxInhouseKm?: number;
    partnerFallbackFee?: number;
    defaultFee?: number;
  };
};

/**
 * Priority chain:
 *   override (1) → pincode table (2) → free ₹0 (3)
 *
 * Shipping is charged ONLY for pincodes configured in the Pincodes table (or a
 * per-customer override). Any other address — unknown pincode, or none — is
 * delivered free. `destination`/distance is accepted for backward-compat but
 * ignored. `store.defaultFee` (usually the now-zero DEFAULT_DELIVERY_FEE) is
 * the no-match fallback and defaults to 0, so we never block an order.
 */
export function resolveDeliveryFeeWithGeo(
  input: ResolveFeeWithGeoInputs,
): ResolvedFee {
  const { customerOverride, pincodeFees, pincode, store } = input;

  const defaultFee = store.defaultFee ?? DEFAULT_DELIVERY_FEE;

  if (customerOverride != null) {
    return { amount: customerOverride, source: "override", handledByInhouseRider: true };
  }
  if (pincode && pincodeFees[pincode] != null) {
    return { amount: pincodeFees[pincode], source: "pincode", handledByInhouseRider: true };
  }
  // No configured pincode fee → free for now; admin may add a shipping charge
  // after the order. Tagged "unset" so the checkout can hint at that.
  return { amount: defaultFee, source: "unset", handledByInhouseRider: true };
}
