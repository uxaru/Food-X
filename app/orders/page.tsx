import Link from "next/link";
import { getSession } from "@/lib/session";
import { listOrdersForCustomer } from "@/lib/db/orders";
import { SignOutButton } from "@/components/SignOutButton";
import { BottomNav } from "@/components/BottomNav";
import { OrdersTabs } from "./OrdersTabs";

export const dynamic = "force-dynamic";

export default async function OrdersPage() {
  const session = await getSession();

  if (!session) {
    return (
      <main className="mx-auto max-w-md px-5 py-12 sm:max-w-2xl sm:px-8">
        <h1 className="text-2xl font-semibold">My orders</h1>
        <Link
          href="/login?next=%2Forders"
          className="mt-4 inline-block rounded-md bg-brand-green px-5 py-2.5 text-sm font-medium text-white"
        >
          Sign in
        </Link>
      </main>
    );
  }

  if (session.role !== "customer") {
    return (
      <main className="mx-auto max-w-md px-5 py-12 sm:max-w-2xl sm:px-8">
        <h1 className="text-2xl font-semibold">My orders</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          You&rsquo;re signed in as <strong>{session.role}</strong>. Order history is only shown for
          customer accounts.
        </p>
        <div className="mt-6 flex gap-3">
          {session.role === "admin" && (
            <Link
              href="/admin/orders"
              className="rounded-md bg-brand-green px-5 py-2.5 text-sm font-medium text-white"
            >
              Admin orders
            </Link>
          )}
          <SignOutButton className="rounded-md border border-border px-5 py-2.5 text-sm font-medium" />
        </div>
      </main>
    );
  }

  const orders = await listOrdersForCustomer(session.customerId);
  // Upcoming = still in flight (queued or out for delivery).
  // Past = delivered or cancelled.
  const upcoming = orders.filter(
    (o) => o.delivery_status === "queued" || o.delivery_status === "out",
  );
  const past = orders.filter(
    (o) => o.delivery_status === "delivered" || o.delivery_status === "canceled",
  );

  return (
    <main className="mx-auto max-w-md pb-24 sm:max-w-3xl md:max-w-4xl">
      <header className="px-5 pt-6 pb-3 sm:px-8 sm:pt-10">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">My orders</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">Track and revisit your orders.</p>
      </header>

      <section className="px-5 pt-3 sm:px-8">
        {orders.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-muted p-8 text-center text-sm text-muted-foreground">
            No orders yet. Your next meal is one tap away.
          </div>
        ) : (
          <OrdersTabs upcoming={upcoming} past={past} />
        )}
      </section>

      <BottomNav />
    </main>
  );
}
