export const TZ = process.env.TIMEZONE ?? "Asia/Kolkata";
// No flat default delivery fee — delivery is FREE (₹0) unless the customer's
// pincode has a configured fee in the Pincodes table (or a per-customer
// override is set). Both still take precedence in the fee resolver; only the
// "no match" fallback changed from a flat ₹20 to ₹0.
export const DEFAULT_DELIVERY_FEE = 0;
export const UPI_VPA = process.env.UPI_VPA ?? "foodx@upi";
export const UPI_NAME = process.env.UPI_NAME ?? "Food X";

// Phone shown on the customer-facing "Bulk orders" banner. Falls back to the
// first number in ADMIN_PHONES so a single .env entry covers both auth +
// contact UX. 10 digits, no country code.
export const CONTACT_PHONE =
  process.env.CONTACT_PHONE ??
  (process.env.ADMIN_PHONES ?? "9999999999").split(",")[0].trim();

// Store location for distance-based delivery fee + Google Maps route origin.
// Defaults are placeholders — set real values in .env.local / Hostinger.
export const STORE_LAT = Number(process.env.STORE_LAT ?? 12.972442);
export const STORE_LNG = Number(process.env.STORE_LNG ?? 80.220123);
export const STORE_ADDRESS = process.env.STORE_ADDRESS ?? "Food X store";

// Distance-based delivery fee math (used when pincode_fees doesn't cover
// the customer's address).
export const PER_KM_DELIVERY_FEE = Number(process.env.PER_KM_DELIVERY_FEE ?? 15);
export const MAX_INHOUSE_KM = Number(process.env.MAX_INHOUSE_KM ?? 10);
export const PARTNER_FALLBACK_FEE = Number(process.env.PARTNER_FALLBACK_FEE ?? 150);
