import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getSession } from "@/lib/session";
import { getCustomerById } from "@/lib/db/customers";
import { getCustomerTab } from "@/lib/db/orders";
import { rupee, formatMealLabel } from "@/lib/format";
import { BottomNav } from "@/components/BottomNav";

export const dynamic = "force-dynamic";

function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    timeZone: "UTC",
  });
}

export default async function OutstandingPage() {
  const session = await getSession();
  if (!session) redirect("/login?next=%2Foutstanding");
  if (session.role !== "customer") redirect("/");

  const customer = await getCustomerById(session.customerId);
  if (!customer) redirect("/");

  // Tab membership comes from the customer's ORDERS, not from
  // `customers.payment_term` — that profile column is unmaintained ('prepaid'
  // on virtually every row), so gating on it redirected real monthly customers
  // away from their own dues and showed them nothing owed.
  const tab = await getCustomerTab(customer.id);
  if (!tab.loadError && tab.orders.length === 0) redirect("/profile");
  const termLabel = tab.term === "weekly" ? "Weekly" : "Monthly";

  return (
    <main className="mx-auto max-w-md pb-28 sm:max-w-2xl">
      <header className="px-5 pt-6 pb-3 sm:px-8 sm:pt-10">
        <Link
          href="/profile"
          className="inline-flex items-center gap-2 -ml-1 px-1 py-1.5 text-base font-semibold text-foreground"
        >
          <ArrowLeft className="h-5 w-5" strokeWidth={2.5} /> Profile
        </Link>
        <h1 className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl">
          Order Outstanding Amount
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Your {termLabel.toLowerCase()} tab — total to pay, what&rsquo;s settled, and what&rsquo;s
          left.
        </p>
      </header>

      {/* Totals */}
      <section className="px-5 sm:px-8">
        <div className="rounded-2xl bg-emerald-700 p-5 text-white shadow-md shadow-emerald-900/20">
          <div className="text-[10px] font-bold uppercase tracking-[0.22em] text-emerald-100/90">
            Remaining to pay
          </div>
          <div className="mt-1 text-4xl font-black tracking-tight tabular-nums">
            {rupee(tab.remaining)}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-emerald-100/80">
                Total billed
              </div>
              <div className="font-bold tabular-nums">{rupee(tab.totalBilled)}</div>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-emerald-100/80">
                Already paid
              </div>
              <div className="font-bold tabular-nums">{rupee(tab.alreadyPaid)}</div>
            </div>
          </div>
          <p className="mt-3 text-xs leading-snug text-white/80">
            {termLabel} billing — settle the remaining amount with Food X. Online payment is
            coming soon; for now we&rsquo;ll collect it from you directly.
          </p>
        </div>
      </section>

      {/* Order list */}
      <section className="px-5 pt-5 sm:px-8">
        <h2 className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
          {/* Bills still due only — settled ones are not part of what is owed. */}
          {tab.outstanding.length} {tab.outstanding.length === 1 ? "bill" : "bills"} due
        </h2>
        {tab.loadError ? (
          // Never say "all settled" when the read failed — that is how a
          // transient error used to tell a customer they owed nothing.
          <div className="mt-3 rounded-2xl border border-dashed border-amber-300 bg-amber-50 px-5 py-10 text-center text-sm text-amber-900">
            We couldn&rsquo;t load your tab just now. Please refresh — your balance has not
            changed.
          </div>
        ) : tab.outstanding.length === 0 ? (
          <div className="mt-3 rounded-2xl border border-dashed border-border bg-muted/30 px-5 py-10 text-center text-sm text-muted-foreground">
            Nothing on your tab right now. You&rsquo;re all settled 🎉
          </div>
        ) : (
          <ul className="mt-3 space-y-2">
            {tab.outstanding.map((o) => {
              const qty = o.items.reduce((s, it) => s + it.quantity, 0);
              const first = o.items[0];
              return (
                <li
                  key={o.id}
                  className="rounded-xl border border-border bg-white p-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {o.order_no && (
                          <span className="font-mono text-[11px] font-semibold text-brand-green">
                            {o.order_no}
                          </span>
                        )}
                        <span className="text-xs text-muted-foreground">
                          {formatMealLabel(o.meal_type as "lunch" | "dinner" | "festival")} ·{" "}
                          {shortDate(o.meal_date)}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-sm text-foreground">
                        {qty} item{qty === 1 ? "" : "s"}
                        {first ? ` · ${first.quantity}× ${first.label}` : ""}
                        {o.items.length > 1 ? ` +${o.items.length - 1} more` : ""}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-sm font-bold tabular-nums">{rupee(o.total)}</div>
                      <span
                        className={[
                          "mt-0.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider",
                          o.due <= 0
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800",
                        ].join(" ")}
                      >
                        {o.due <= 0
                          ? "Paid"
                          : o.paid_amount > 0
                            ? `${rupee(o.due)} due`
                            : "Unpaid"}
                      </span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <BottomNav />
    </main>
  );
}
