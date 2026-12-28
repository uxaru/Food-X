/**
 * UPI VPA rotation. NPCI / receiving banks cap a single VPA at ₹50,000
 * received per day, so we shard incoming payments across the VPAs admin
 * configures from /admin/settings/payments.
 *
 * Storage:
 *   - `upi_accounts` table holds the VPAs (active toggle + sort order).
 *   - `app_settings` key/value table holds the daily limit (rupees).
 *   - Legacy `UPI_VPA` env var stays as the absolute fallback for orders
 *     created before rotation was set up (i.e. orders.vpa = null).
 *
 * The picker is called at order creation (lib/db/orders.ts) and stamps the
 * chosen VPA onto the order row so the customer always sees the same UPI ID
 * even on reopen.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { formatInTimeZone } from "date-fns-tz";
import { supabaseAdmin } from "./supabase/server";
import { TZ, UPI_NAME, UPI_VPA } from "./constants";

export type UpiAccount = {
  id: string;
  vpa: string;
  name: string | null;
  active: boolean;
  sort_order: number;
};

export type UpiAccountInput = {
  vpa: string;
  name?: string | null;
  active?: boolean;
  sort_order?: number;
};

const DAILY_LIMIT_KEY = "upi_vpa_daily_limit";
const DAILY_LIMIT_DEFAULT = 50000;

// ─── QR images ─────────────────────────────────────────────────────────────

/** Where the pre-generated QR PNGs live, named `<vpa>.png`. */
const QR_DIR = "UPI";

/**
 * Public URL of the saved QR image for a VPA, or null when no PNG has been
 * added for it yet — callers fall back to a placeholder rather than render a
 * broken image. Adding a new account is a file drop (`public/UPI/<vpa>.png`),
 * no code change.
 *
 * Server-only: reads the filesystem.
 */
export function upiQrPath(vpa: string): string | null {
  // Guard against a VPA escaping the directory via the filename.
  if (!/^[A-Za-z0-9.\-_]+@[A-Za-z0-9.\-_]+$/.test(vpa)) return null;
  const file = `${vpa}.png`;
  return existsSync(path.join(process.cwd(), "public", QR_DIR, file))
    ? `/${QR_DIR}/${file}`
    : null;
}

// ─── settings reads ────────────────────────────────────────────────────────

export async function listUpiAccounts(opts?: {
  activeOnly?: boolean;
}): Promise<UpiAccount[]> {
  try {
    let q = supabaseAdmin()
      .from("upi_accounts")
      .select("id, vpa, name, active, sort_order")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });
    if (opts?.activeOnly) q = q.eq("active", true);
    const { data, error } = await q;
    if (error) {
      console.warn("listUpiAccounts:", error.message);
      return [];
    }
    return (data ?? []) as UpiAccount[];
  } catch (err) {
    console.warn("listUpiAccounts threw:", (err as Error).message);
    return [];
  }
}

export async function getUpiDailyLimit(): Promise<number> {
  try {
    const { data } = await supabaseAdmin()
      .from("app_settings")
      .select("value")
      .eq("key", DAILY_LIMIT_KEY)
      .maybeSingle();
    const raw = data?.value;
    const parsed = raw == null ? NaN : Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : DAILY_LIMIT_DEFAULT;
  } catch {
    return DAILY_LIMIT_DEFAULT;
  }
}

// ─── settings writes (admin) ───────────────────────────────────────────────

export async function setUpiDailyLimit(limit: number): Promise<void> {
  if (!Number.isFinite(limit) || limit <= 0) {
    throw new Error("Limit must be a positive number");
  }
  const { error } = await supabaseAdmin()
    .from("app_settings")
    .upsert(
      { key: DAILY_LIMIT_KEY, value: String(Math.round(limit)), updated_at: new Date().toISOString() },
      { onConflict: "key" },
    );
  if (error) throw error;
}

export async function createUpiAccount(input: UpiAccountInput): Promise<UpiAccount> {
  const vpa = input.vpa.trim().toLowerCase();
  if (!/^[a-z0-9._-]+@[a-z0-9._-]+$/.test(vpa)) {
    throw new Error("Invalid UPI ID. Expected format: name@bank");
  }
  const { data, error } = await supabaseAdmin()
    .from("upi_accounts")
    .insert({
      vpa,
      name: input.name?.trim() || null,
      active: input.active ?? true,
      sort_order: input.sort_order ?? 0,
    })
    .select("id, vpa, name, active, sort_order")
    .single();
  if (error) {
    if (error.code === "23505") throw new Error("This UPI ID is already added");
    throw error;
  }
  return data as UpiAccount;
}

export async function updateUpiAccount(
  id: string,
  patch: Partial<UpiAccountInput>,
): Promise<void> {
  const dbPatch: Record<string, unknown> = {};
  if (patch.vpa != null) {
    const vpa = patch.vpa.trim().toLowerCase();
    if (!/^[a-z0-9._-]+@[a-z0-9._-]+$/.test(vpa)) {
      throw new Error("Invalid UPI ID. Expected format: name@bank");
    }
    dbPatch.vpa = vpa;
  }
  if (patch.name !== undefined) dbPatch.name = patch.name?.trim() || null;
  if (patch.active !== undefined) dbPatch.active = patch.active;
  if (patch.sort_order !== undefined) dbPatch.sort_order = patch.sort_order;
  if (Object.keys(dbPatch).length === 0) return;
  const { error } = await supabaseAdmin().from("upi_accounts").update(dbPatch).eq("id", id);
  if (error) {
    if (error.code === "23505") throw new Error("This UPI ID is already added");
    throw error;
  }
}

export async function deleteUpiAccount(id: string): Promise<void> {
  const { error } = await supabaseAdmin().from("upi_accounts").delete().eq("id", id);
  if (error) throw error;
}

// ─── today's billed totals ─────────────────────────────────────────────────

function todayBoundsTz(): { fromIso: string; toIso: string } {
  const now = new Date();
  const today = formatInTimeZone(now, TZ, "yyyy-MM-dd");
  const tomorrow = formatInTimeZone(
    new Date(now.getTime() + 24 * 60 * 60 * 1000),
    TZ,
    "yyyy-MM-dd",
  );
  return {
    fromIso: `${today}T00:00:00+05:30`,
    toIso: `${tomorrow}T00:00:00+05:30`,
  };
}

/**
 * Sum of `orders.total` per VPA for today, restricted to UPI-bound rows that
 * are *actually consuming* receive quota: pending / paid, not cancelled.
 */
export async function getTodayVpaTotals(): Promise<Record<string, number>> {
  const { fromIso, toIso } = todayBoundsTz();
  try {
    const { data, error } = await supabaseAdmin()
      .from("orders")
      .select("vpa, total, source, payment_status")
      .gte("created_at", fromIso)
      .lt("created_at", toIso)
      .in("payment_status", ["pending", "paid"])
      .neq("delivery_status", "canceled")
      .not("vpa", "is", null);
    if (error) {
      console.warn("getTodayVpaTotals:", error.message);
      return {};
    }
    const totals: Record<string, number> = {};
    for (const row of (data ?? []) as {
      vpa: string | null;
      total: number;
      source: string | null;
      payment_status: string;
    }[]) {
      if (!row.vpa) continue;
      // Admin call-in orders aren't tied to a real account until acknowledged
      // as paid (which stamps the actual VPA). A still-pending "Admin ordered"
      // order shouldn't count toward any account's daily cap.
      if (row.source === "admin" && row.payment_status === "pending") continue;
      totals[row.vpa] = (totals[row.vpa] ?? 0) + Number(row.total);
    }
    return totals;
  } catch (err) {
    console.warn("getTodayVpaTotals threw:", (err as Error).message);
    return {};
  }
}

// ─── selection ─────────────────────────────────────────────────────────────

export type PickedVpa = { vpa: string; name: string; degraded: boolean };

/**
 * Pick a VPA for an incoming order. Returns null when no VPAs are configured
 * (caller falls back to the legacy `UPI_VPA` env constant).
 */
export async function pickUpiVpa({
  amount,
}: {
  amount: number;
}): Promise<PickedVpa | null> {
  const [accounts, limit, totals] = await Promise.all([
    listUpiAccounts({ activeOnly: true }),
    getUpiDailyLimit(),
    getTodayVpaTotals(),
  ]);
  if (accounts.length === 0) return null;
  return chooseVpa(accounts, totals, amount, limit);
}

/** Pure selection rule, exported for unit tests. */
export function chooseVpa(
  accounts: UpiAccount[],
  totals: Record<string, number>,
  amount: number,
  limit: number,
): PickedVpa | null {
  if (accounts.length === 0) return null;
  const annotated = accounts.map((a) => ({
    ...a,
    used: totals[a.vpa] ?? 0,
    remaining: limit - (totals[a.vpa] ?? 0),
  }));
  const fitting = annotated.filter((a) => a.remaining >= amount);
  const winner = fitting.length
    ? fitting.reduce((best, cur) => (cur.used < best.used ? cur : best))
    : annotated.reduce((best, cur) => (cur.remaining > best.remaining ? cur : best));
  return {
    vpa: winner.vpa,
    name: winner.name?.trim() || UPI_NAME,
    degraded: fitting.length === 0,
  };
}

// ─── customer-surface helper ───────────────────────────────────────────────

/**
 * Resolve VPA + display name for an existing order. Single source of truth
 * for the customer page, invoice and thermal print. The display name is the
 * UPI_NAME env constant by default; a per-account `name` override can be
 * configured later if the merchant wants distinct labels per acquirer.
 */
export function resolveOrderVpa(order: { vpa?: string | null }): {
  vpa: string;
  name: string;
} {
  return { vpa: order.vpa?.trim() || UPI_VPA, name: UPI_NAME };
}
