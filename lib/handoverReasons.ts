/**
 * Why a rider handed over less cash than they were holding.
 *
 * Shared by the delivery manager's Payment tab and the admin Payments page so
 * the two never drift. The column is free text, so moving this to admin settings
 * later needs no migration.
 */
export const SHORTFALL_REASONS = [
  "Kept for change float",
  "Customer paid later",
  "Cash short",
  "Handing rest tomorrow",
] as const;
