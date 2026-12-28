import { redirect } from "next/navigation";
import { firstGrantedRoute, type AdminGrant } from "@/lib/grants";
import { getSession, type SessionData } from "@/lib/session";

type AdminSession = Extract<SessionData, { role: "admin" }>;

/**
 * Page-level guard. Sub-admins without the named grant get bounced to their
 * first granted page (or away from the admin area entirely if they have
 * none). Full admins pass through. Returns the admin session so the page
 * can read e.g. `session.isFullAdmin` for inline UI gating.
 */
export async function pageGuardGrant(grant: AdminGrant): Promise<AdminSession> {
  const s = await getSession();
  if (!s) redirect("/login?next=/admin");
  if (s.role !== "admin") redirect("/");
  if (!s.isFullAdmin && !s.grants.includes(grant)) {
    redirect(firstGrantedRoute(s.grants) ?? "/admin");
  }
  return s;
}

/**
 * Page-level guard that passes if the admin holds *any* of the named grants.
 * Used for pages reachable from multiple sections (e.g. New order).
 */
export async function pageGuardAnyGrant(grants: AdminGrant[]): Promise<AdminSession> {
  const s = await getSession();
  if (!s) redirect("/login?next=/admin");
  if (s.role !== "admin") redirect("/");
  if (!s.isFullAdmin && !grants.some((g) => s.grants.includes(g))) {
    redirect(firstGrantedRoute(s.grants) ?? "/admin");
  }
  return s;
}

/** Pages only full admins can see (Today, Delivery, …). */
export async function pageGuardFullAdmin(): Promise<AdminSession> {
  const s = await getSession();
  if (!s) redirect("/login?next=/admin");
  if (s.role !== "admin") redirect("/");
  if (!s.isFullAdmin) redirect(firstGrantedRoute(s.grants) ?? "/");
  return s;
}

/**
 * Any admin — full or sub-admin — can see this page. Use for device-level
 * setup screens (printer pairing, etc.) that aren't tied to a specific
 * grant but every admin needs access to.
 */
export async function pageGuardAnyAdmin(): Promise<AdminSession> {
  const s = await getSession();
  if (!s) redirect("/login?next=/admin");
  if (s.role !== "admin") redirect("/");
  return s;
}
