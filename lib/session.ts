import { cookies } from "next/headers";
import { getIronSession, type SessionOptions } from "iron-session";
import type { AdminGrant } from "./grants";

export type Role = "admin" | "rider" | "customer";

export type SessionData =
  | { role: "admin"; phone: string; grants: AdminGrant[]; isFullAdmin: boolean }
  | { role: "rider"; phone: string; riderId: string }
  | { role: "customer"; phone: string; customerId: string };

type SessionShape = Partial<SessionData>;

const SESSION_COOKIE = "foodx_session";

function sessionOptions(): SessionOptions {
  const password = process.env.SESSION_SECRET;
  if (!password || password.length < 32) {
    throw new Error("SESSION_SECRET must be set and at least 32 characters long.");
  }
  return {
    password,
    cookieName: SESSION_COOKIE,
    cookieOptions: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 60 * 60 * 24 * 60, // 60 days
    },
  };
}

export async function getSession(): Promise<SessionData | null> {
  const store = await getIronSession<SessionShape>(await cookies(), sessionOptions());
  if (!store.role) return null;
  // Backfill grants for pre-grants admin sessions still in the wild (cookies
  // minted before this field existed). Treat them as full admins until they
  // re-login, after which the login route writes the proper grants.
  if (store.role === "admin" && store.isFullAdmin === undefined) {
    return {
      role: "admin",
      phone: (store as { phone: string }).phone,
      grants: ["items", "customers", "billing", "delivery_partners"],
      isFullAdmin: true,
    };
  }
  return store as SessionData;
}

export async function setSession(data: SessionData) {
  const store = await getIronSession<SessionShape>(await cookies(), sessionOptions());
  Object.assign(store, data);
  await store.save();
}

export async function clearSession() {
  const store = await getIronSession<SessionShape>(await cookies(), sessionOptions());
  store.destroy();
}

/**
 * Strict role check. For role="admin" this requires a *full admin* — sub-admins
 * (admins with limited grants) are rejected. Use `requireGrant(g)` for routes
 * that any admin holding grant `g` should access.
 */
export async function requireRole<R extends Role>(role: R): Promise<Extract<SessionData, { role: R }>> {
  const s = await getSession();
  if (!s || s.role !== role) {
    throw new Error(`Forbidden: ${role} required`);
  }
  if (role === "admin" && s.role === "admin" && !s.isFullAdmin) {
    throw new Error("Forbidden: full admin required");
  }
  return s as Extract<SessionData, { role: R }>;
}

/**
 * Allow any admin (full or sub-admin) holding the named grant. Full admins
 * pass implicitly because they hold every grant.
 */
export async function requireGrant(
  grant: AdminGrant,
): Promise<Extract<SessionData, { role: "admin" }>> {
  const s = await getSession();
  if (!s || s.role !== "admin") {
    throw new Error("Forbidden: admin required");
  }
  if (!s.isFullAdmin && !s.grants.includes(grant)) {
    throw new Error(`Forbidden: ${grant} grant required`);
  }
  return s;
}

/**
 * Allow any admin holding *at least one* of the named grants. Use for surfaces
 * reachable from more than one section (e.g. New order, opened from both Orders
 * (billing) and Campaigns (items)).
 */
export async function requireAnyGrant(
  grants: AdminGrant[],
): Promise<Extract<SessionData, { role: "admin" }>> {
  const s = await getSession();
  if (!s || s.role !== "admin") {
    throw new Error("Forbidden: admin required");
  }
  if (!s.isFullAdmin && !grants.some((g) => s.grants.includes(g))) {
    throw new Error(`Forbidden: one of [${grants.join(", ")}] required`);
  }
  return s;
}
