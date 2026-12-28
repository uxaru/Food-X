/**
 * Admin sub-permission scopes. A "full admin" (phone listed in ADMIN_PHONES)
 * implicitly has every grant. A "sub-admin" gets the admin role at login but
 * only the grants enumerated in SUBADMIN_GRANTS for their phone.
 *
 * Grant → admin surface mapping:
 *   items              → /admin/dishes        + /api/dishes/**
 *                        + /admin/menu (Campaigns) + /api/menus/**
 *   customers          → /admin/customers     + /api/customers/**
 *   billing            → /admin/payments      + /api/admin/payments/**
 *                        + /admin/orders read-only (for invoice print)
 *   delivery_partners  → /admin/riders        + /api/admin/riders/**
 *                        + /admin/pincodes    + /api/pincodes/**
 *   kitchen            → /admin/kitchen       (read-only portion totals)
 *   delivery           → /admin/delivery      (delivery kanban / dispatch)
 *   today              → /admin               (Today dashboard / overview)
 */
export const ADMIN_GRANTS = [
  "items",
  "customers",
  "billing",
  "delivery_partners",
  "kitchen",
  "delivery",
  "today",
] as const;
export type AdminGrant = (typeof ADMIN_GRANTS)[number];

/**
 * Full admins ("super admins") baked into the build. `ADMIN_PHONES` in the
 * server environment is still honoured and is the place to add people without
 * a deploy — but that env var lives only in the Hostinger Node app's settings
 * (it is not in git and the deploy workflow never ships it), so a wiped or
 * stale value used to lock the owner out of /admin entirely. This list is the
 * floor: these numbers are full admins regardless of the environment.
 */
const FULL_ADMIN_PHONES: string[] = ["9999999999"]; // placeholder: replace with the Food X owner's 10-digit number

export function isFullAdminPhone(phone: string): boolean {
  return FULL_ADMIN_PHONES.includes(phone);
}

/**
 * Phones that get admin access with a limited grant set. Edit this map to
 * add or revoke sub-admin access. Keys are 10-digit Indian mobile numbers.
 */
const SUBADMIN_GRANTS: Record<string, AdminGrant[]> = {
  // "10-digit phone": ["today", "items", "customers", "billing", "kitchen", "delivery_partners", "delivery"],
};

export function isSubadminPhone(phone: string): boolean {
  return phone in SUBADMIN_GRANTS;
}

export function subadminGrants(phone: string): AdminGrant[] {
  return SUBADMIN_GRANTS[phone] ?? [];
}

/** First route from a grant list — used to land sub-admins after login. */
export function firstGrantedRoute(grants: AdminGrant[]): string | null {
  for (const g of grants) {
    switch (g) {
      case "items":
        return "/admin/dishes";
      case "customers":
        return "/admin/customers";
      case "billing":
        return "/admin/payments";
      case "delivery_partners":
        return "/admin/riders";
      case "kitchen":
        return "/admin/kitchen";
      case "delivery":
        return "/admin/delivery";
      case "today":
        return "/admin";
    }
  }
  return null;
}
