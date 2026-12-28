import { formatInTimeZone } from "date-fns-tz";
import { supabaseAdmin } from "../supabase/server";
import { TZ } from "../constants";
import { chunkedIn } from "./chunkedIn";
import type { Customer, PaymentTerm } from "./types";

/** The arrangement a customer is billed on, when it is a tab. */
export type TabTerm = "weekly" | "monthly";

/**
 * Which of these customers are billed on a weekly/monthly tab, and which one.
 *
 * Asked of the CUSTOMER, not of one order, because the two disagree in
 * production. `customers.payment_term` reads 'prepaid' on ~2,629 of 2,638 rows
 * (a bulk-import artifact), and order creation trusts that column — so a real
 * weekly customer's orders are born 'pending'/'prepaid' and look, row by row,
 * exactly like a pay-per-order UPI stop. 35 live customers are in that state.
 * Anything that keys off a single order's `payment_status` therefore cannot tell
 * a tab customer from a per-order one, which is how riders came to settle tab
 * orders at the door: their stop said COLLECT UPI.
 *
 * So membership is the UNION of both sources:
 *   - the stored arrangement, authoritative when someone has maintained it
 *   - any tab order the customer has ever had, which is what is actually true
 * Where the orders show both terms, the more frequent one wins.
 *
 * Answering "is this a tab customer" cannot depend on the record being correct —
 * being wrong in that direction takes money at the door that belongs on a bill.
 */
export async function tabTermsForCustomers(
  customerIds: string[],
  /**
   * How far back a tab order still counts as evidence of a live arrangement.
   *
   * Generous on purpose. A monthly customer can order sporadically, so a short
   * window would drop them out and hand the rider a collection again. The two
   * failure directions are not symmetric: blocking a genuine per-order customer
   * means admin settles that order instead — visible and recoverable — while
   * missing a tab customer takes money at the door that belonged on a bill, and
   * nobody notices until the tab reads ₹0.
   */
  sinceDays = 180,
): Promise<Map<string, TabTerm>> {
  const out = new Map<string, TabTerm>();
  const ids = [...new Set(customerIds)];
  if (ids.length === 0) return out;
  const sb = supabaseAdmin();
  const since = new Date();
  since.setDate(since.getDate() - sinceDays);
  const sinceIso = formatInTimeZone(since, TZ, "yyyy-MM-dd");

  // Source 1: the stored arrangement.
  const stored = await chunkedIn<{ id: string; payment_term: PaymentTerm }>(
    ids,
    (batch) => sb.from("customers").select("id, payment_term").in("id", batch),
    "tabTermsForCustomers.customers",
  );
  for (const c of stored) {
    if (c.payment_term === "weekly" || c.payment_term === "monthly") {
      out.set(c.id, c.payment_term);
    }
  }

  // Source 2: the customer's own recent tab orders — same predicate
  // getCustomerTab uses, bounded by `sinceDays`.
  const tabOrders = await chunkedIn<{
    customer_id: string;
    payment_status: string;
    payment_term_snapshot: string | null;
  }>(
    ids,
    (batch) =>
      sb
        .from("orders")
        .select("customer_id, payment_status, payment_term_snapshot")
        .in("customer_id", batch)
        .gte("meal_date", sinceIso)
        .or("payment_term_snapshot.in.(weekly,monthly),payment_status.in.(weekly,monthly)")
        .neq("delivery_status", "canceled"),
    "tabTermsForCustomers.orders",
  );
  const counts = new Map<string, { weekly: number; monthly: number }>();
  for (const o of tabOrders) {
    const term =
      o.payment_term_snapshot === "monthly" || o.payment_status === "monthly"
        ? "monthly"
        : o.payment_term_snapshot === "weekly" || o.payment_status === "weekly"
          ? "weekly"
          : null;
    if (!term) continue;
    const c = counts.get(o.customer_id) ?? { weekly: 0, monthly: 0 };
    c[term] += 1;
    counts.set(o.customer_id, c);
  }
  for (const [customerId, c] of counts) {
    // A stored weekly/monthly is a deliberate answer, so it is not overridden by
    // history — only customers with no stored tab term are decided by their orders.
    if (out.has(customerId)) continue;
    out.set(customerId, c.monthly > c.weekly ? "monthly" : "weekly");
  }
  return out;
}

export async function getCustomerById(id: string): Promise<Customer | null> {
  try {
    const { data } = await supabaseAdmin()
      .from("customers")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    return (data as Customer | null) ?? null;
  } catch {
    return null;
  }
}

export async function updateCustomerProfile(
  id: string,
  patch: {
    name?: string;
    default_address?: string;
    default_pincode?: string;
  },
): Promise<void> {
  const { error } = await supabaseAdmin().from("customers").update(patch).eq("id", id);
  if (error) throw error;
}

export type CustomerInput = {
  phone: string;
  name: string;
  default_address?: string | null;
  default_pincode?: string | null;
  payment_term?: PaymentTerm;
  delivery_fee_override?: number | null;
  preferred_rider_id?: string | null;
  notes?: string | null;
};

export type CustomerPage = {
  rows: Customer[];
  /** Total matching the search, for the pager. */
  total: number;
};

/** Neutralises PostgREST's `or=` delimiters so a comma or paren typed into the
 *  search box cannot break out of the filter expression. */
function likePattern(search: string): string {
  return `%${search.trim().replace(/[(),]/g, " ")}%`;
}

/**
 * One page of customers, filtered and counted in SQL.
 *
 * This used to return the ENTIRE table — a `while` loop paging past PostgREST's
 * 1000-row cap — because the admin screen filtered client-side. At 2,637 rows
 * that cost ~2.4s and serialised the whole directory into the page payload just
 * to render 50 names.
 *
 * Searching in Postgres is also more correct than the filter it replaces: the
 * client-side version could only ever match rows that had already been shipped,
 * so it silently missed anyone past the fetch — the exact failure the old
 * exhaustion loop was added to paper over.
 */
export async function listCustomers(
  search?: string,
  opts?: { limit?: number; offset?: number },
): Promise<CustomerPage> {
  try {
    const limit = opts?.limit ?? 50;
    const offset = opts?.offset ?? 0;
    // `id` breaks ties so the sort is TOTAL. Ordering by created_at alone is not
    // unique, and a non-unique sort with .range() lets the engine order tied rows
    // differently between two requests — so rows straddling a page boundary get
    // skipped or repeated. That was not hypothetical: sweeping this table by
    // created_at alone returned 2,638 rows of which only 2,633 were distinct,
    // meaning 5 real customers were never returned at all — unsearchable in the
    // admin UI while still holding their phone numbers on the unique constraint.
    let q = supabaseAdmin()
      .from("customers")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + limit - 1);
    if (search && search.trim()) {
      const s = likePattern(search);
      q = q.or(`name.ilike.${s},phone.ilike.${s},default_pincode.ilike.${s}`);
    }
    const { data, error, count } = await q;
    if (error) throw error;
    return { rows: (data as Customer[]) ?? [], total: count ?? 0 };
  } catch {
    return { rows: [], total: 0 };
  }
}

export async function createCustomer(input: CustomerInput): Promise<Customer> {
  const { data, error } = await supabaseAdmin()
    .from("customers")
    .insert({
      phone: input.phone,
      name: input.name,
      default_address: input.default_address ?? null,
      default_pincode: input.default_pincode ?? null,
      payment_term: input.payment_term ?? "prepaid",
      delivery_fee_override: input.delivery_fee_override ?? null,
      preferred_rider_id: input.preferred_rider_id ?? null,
      notes: input.notes ?? null,
    })
    .select()
    .single();
  if (error) throw error;
  return data as Customer;
}

export async function updateCustomer(id: string, input: Partial<CustomerInput>): Promise<Customer> {
  const { data, error } = await supabaseAdmin()
    .from("customers")
    .update(input)
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data as Customer;
}

/**
 * Hard-deletes a customer. Cascades to customer_addresses and nulls out
 * unknown_pincode_attempts. Will FAIL with a 23503 (foreign_key_violation)
 * if the customer has any orders or payments — those use ON DELETE RESTRICT
 * so historical financial data is preserved. Callers should surface the
 * "has past orders/payments" message in that case.
 */
export async function deleteCustomer(id: string): Promise<void> {
  const { error } = await supabaseAdmin().from("customers").delete().eq("id", id);
  if (error) throw error;
}
