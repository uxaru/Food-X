import Link from "next/link";
import { getSession } from "@/lib/session";
import { getCustomerById } from "@/lib/db/customers";
import { getPincodeFeesMap } from "@/lib/db/pincodes";
import { listAddresses } from "@/lib/db/addresses";
import {
  DEFAULT_DELIVERY_FEE,
  PER_KM_DELIVERY_FEE,
  STORE_ADDRESS,
  STORE_LAT,
  STORE_LNG,
} from "@/lib/constants";
import { SignOutButton } from "@/components/SignOutButton";
import { BottomNav } from "@/components/BottomNav";
import { CartView } from "./CartView";

export const dynamic = "force-dynamic";

export default async function CartPage() {
  const session = await getSession();

  // Not signed in at all
  if (!session) {
    return (
      <main className="mx-auto max-w-md px-5 pb-24 pt-12 sm:max-w-2xl sm:px-8">
        <h1 className="text-2xl font-bold tracking-tight">Your cart</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Please sign in with your phone number to continue checkout.
        </p>
        <Link
          href="/login?next=%2Fcart"
          className="mt-6 inline-flex items-center rounded-xl bg-foreground px-5 py-3 text-sm font-bold text-white shadow-sm hover:bg-black"
        >
          Sign in
        </Link>
        <BottomNav />
      </main>
    );
  }

  // Signed in as admin — shouldn't check out as customer; direct them to the right flow.
  if (session.role === "admin") {
    return (
      <main className="mx-auto max-w-md px-5 pb-24 pt-12 sm:max-w-2xl sm:px-8">
        <h1 className="text-2xl font-bold tracking-tight">You&rsquo;re signed in as admin</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Admin accounts can&rsquo;t check out through this cart. Use{" "}
          <Link href="/admin/new-order" className="font-semibold text-foreground underline">
            New order
          </Link>{" "}
          to place an order on behalf of a customer, or sign out and use a different phone number
          to place your own order.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/admin/new-order"
            className="inline-flex items-center rounded-xl bg-foreground px-5 py-3 text-sm font-bold text-white hover:bg-black"
          >
            Go to New order
          </Link>
          <SignOutButton className="inline-flex items-center rounded-xl border border-border px-5 py-3 text-sm font-semibold" />
        </div>
      </main>
    );
  }

  // Signed in as rider — similar message.
  if (session.role === "rider") {
    return (
      <main className="mx-auto max-w-md px-5 pb-24 pt-12 sm:max-w-2xl sm:px-8">
        <h1 className="text-2xl font-bold tracking-tight">You&rsquo;re signed in as rider</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Rider accounts can&rsquo;t place orders. Sign out to order with a customer phone.
        </p>
        <div className="mt-6">
          <SignOutButton className="inline-flex items-center rounded-xl border border-border px-5 py-3 text-sm font-semibold" />
        </div>
      </main>
    );
  }

  const customer = await getCustomerById(session.customerId);
  if (!customer) {
    return (
      <main className="mx-auto max-w-md px-5 pb-24 pt-12 sm:max-w-2xl sm:px-8">
        <h1 className="text-2xl font-bold tracking-tight">Session expired</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Please sign in again to continue.
        </p>
        <div className="mt-6">
          <SignOutButton className="inline-flex items-center rounded-xl bg-foreground px-5 py-3 text-sm font-bold text-white hover:bg-black">
            Sign in again
          </SignOutButton>
        </div>
      </main>
    );
  }

  const [pincodeFees, addresses] = await Promise.all([
    getPincodeFeesMap(),
    listAddresses(customer.id),
  ]);

  return (
    <CartView
      customer={{
        id: customer.id,
        name: customer.name,
        default_address: customer.default_address,
        default_pincode: customer.default_pincode,
        delivery_fee_override:
          customer.delivery_fee_override != null
            ? Number(customer.delivery_fee_override)
            : null,
        payment_term: customer.payment_term,
      }}
      addresses={addresses}
      pincodeFees={pincodeFees}
      defaultDeliveryFee={DEFAULT_DELIVERY_FEE}
      store={{
        lat: STORE_LAT,
        lng: STORE_LNG,
        address: STORE_ADDRESS,
        perKmFee: PER_KM_DELIVERY_FEE,
        defaultFee: DEFAULT_DELIVERY_FEE,
      }}
    />
  );
}
