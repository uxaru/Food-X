import type { Role } from "./session";
import {
  ADMIN_GRANTS,
  type AdminGrant,
  isFullAdminPhone,
  isSubadminPhone,
  subadminGrants,
} from "./grants";

function parseList(env: string | undefined): string[] {
  if (!env) return [];
  return env
    .split(",")
    .map((s) => s.trim().replace(/\D/g, ""))
    .filter((s) => s.length === 10);
}

export function resolveRole(phone: string): Role {
  const admins = parseList(process.env.ADMIN_PHONES);
  const riders = parseList(process.env.RIDER_PHONES);
  if (admins.includes(phone) || isFullAdminPhone(phone)) return "admin";
  if (isSubadminPhone(phone)) return "admin";
  if (riders.includes(phone)) return "rider";
  return "customer";
}

export function resolveAdmin(phone: string): {
  isAdmin: boolean;
  isFullAdmin: boolean;
  grants: AdminGrant[];
} {
  const admins = parseList(process.env.ADMIN_PHONES);
  // Full admin wins over any sub-admin entry for the same number.
  if (admins.includes(phone) || isFullAdminPhone(phone)) {
    return { isAdmin: true, isFullAdmin: true, grants: [...ADMIN_GRANTS] };
  }
  if (isSubadminPhone(phone)) {
    return { isAdmin: true, isFullAdmin: false, grants: subadminGrants(phone) };
  }
  return { isAdmin: false, isFullAdmin: false, grants: [] };
}
