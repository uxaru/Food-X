import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronRight, MapPin, Receipt, LogOut, Phone, Wallet } from "lucide-react";
import { getSession } from "@/lib/session";
import { getCustomerById } from "@/lib/db/customers";
import { getCustomerTab } from "@/lib/db/orders";
import { rupee } from "@/lib/format";
import { BottomNav } from "@/components/BottomNav";
import { SignOutButton } from "@/components/SignOutButton";
import { InstallApp } from "@/components/pwa/InstallApp";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const session = await getSession();
  if (!session) redirect("/login?next=%2Fprofile");
  if (session.role === "admin") redirect("/admin");
  if (session.role === "rider") redirect("/rider");

  const customer = await getCustomerById(session.customerId);
  // Whether the customer has a tab is decided by their ORDERS, not by
  // `customers.payment_term` — that column is unmaintained ('prepaid' on
  // virtually every row), so this row used to be hidden from the very
  // customers who owed money. See getCustomerTab().
  const tab = await getCustomerTab(session.customerId);
  const onTab = tab.orders.length > 0 || tab.loadError;
  const bills = tab.outstanding;
  const billsTotal = tab.remaining;

  return (
    <main className="mx-auto max-w-md pb-24 sm:max-w-2xl">
      <header className="px-5 pt-6 pb-3 sm:px-8 sm:pt-10">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Profile</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage your account, addresses and orders.
        </p>
      </header>

      <section className="px-5 sm:px-8">
        <div className="rounded-2xl bg-gradient-to-br from-emerald-50 to-green-50 p-5 ring-1 ring-emerald-100">
          <div className="text-[10px] font-bold uppercase tracking-wider text-brand-gold">
            Signed in
          </div>
          <div className="mt-1 text-lg font-bold text-foreground">
            {customer?.name || "Welcome back"}
          </div>
          {customer?.phone && (
            <div className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
              <Phone className="h-3.5 w-3.5" />
              {customer.phone}
            </div>
          )}
        </div>
      </section>

      <section className="px-5 pt-5 sm:px-8">
        <ul className="overflow-hidden rounded-2xl border border-border bg-white">
          {onTab && (
            <ProfileRow
              href="/outstanding"
              icon={Wallet}
              label="Order Outstanding Amount"
              sub={
                tab.loadError
                  ? "Tap to view your tab"
                  : bills.length > 0
                    ? `${rupee(billsTotal)} remaining · ${bills.length} order${bills.length === 1 ? "" : "s"}`
                    : `Your ${tab.term === "weekly" ? "weekly" : "monthly"} tab — all settled`
              }
              accent={bills.length > 0 || tab.loadError}
            />
          )}
          <ProfileRow href="/orders" icon={Receipt} label="My orders" sub="Track and reorder" />
          <ProfileRow
            href="/addresses"
            icon={MapPin}
            label="Saved addresses"
            sub="Add or update where we deliver"
          />
          {/* Hides itself when already installed, so it is only ever here when
              there is something to do. */}
          <InstallApp variant="row" />
        </ul>
      </section>

      <section className="px-5 pt-5 sm:px-8">
        <div className="overflow-hidden rounded-2xl border border-border bg-white">
          <SignOutButton className="flex w-full items-center gap-3 px-4 py-4 text-left text-sm font-semibold text-foreground transition hover:bg-muted/40">
            <LogOut className="h-5 w-5 text-muted-foreground" />
            Sign out
          </SignOutButton>
        </div>
      </section>

      <BottomNav />
    </main>
  );
}

function ProfileRow({
  href,
  icon: Icon,
  label,
  sub,
  accent,
}: {
  href: string;
  icon: typeof MapPin;
  label: string;
  sub: string;
  accent?: boolean;
}) {
  return (
    <li>
      <Link
        href={href}
        className="flex items-center gap-3 px-4 py-4 transition hover:bg-muted/40"
      >
        <span
          className={[
            "grid h-9 w-9 place-items-center rounded-full",
            accent
              ? "bg-emerald-600 text-white"
              : "bg-emerald-50 text-brand-gold",
          ].join(" ")}
        >
          <Icon className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-foreground">{label}</span>
          <span
            className={[
              "block truncate text-xs",
              accent ? "font-semibold text-emerald-700" : "text-muted-foreground",
            ].join(" ")}
          >
            {sub}
          </span>
        </span>
        <ChevronRight className="h-4 w-4 text-muted-foreground" />
      </Link>
    </li>
  );
}
