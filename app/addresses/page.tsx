import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { listAddresses } from "@/lib/db/addresses";
import { BottomNav } from "@/components/BottomNav";
import { AddressManager } from "./AddressManager";

export const dynamic = "force-dynamic";

export default async function AddressesPage() {
  const session = await getSession();
  if (!session) redirect("/login?next=/addresses");
  if (session.role !== "customer") redirect("/");
  const addresses = await listAddresses(session.customerId);
  return (
    <main className="mx-auto max-w-md pb-24 sm:max-w-2xl md:max-w-3xl">
      <header className="px-5 pt-6 pb-3 sm:px-8 sm:pt-10">
        <Link
          href="/profile"
          className="inline-flex items-center gap-2 -ml-1 px-1 py-1.5 text-base font-semibold text-foreground"
        >
          <ArrowLeft className="h-5 w-5" strokeWidth={2.5} /> Profile
        </Link>
        <h1 className="mt-5 text-3xl font-bold tracking-tight sm:text-4xl">Saved addresses</h1>
        <p className="mt-1.5 text-sm text-muted-foreground sm:text-base">
          Pick one when you check out, or add new places like Home, Work, or a friend&rsquo;s.
        </p>
      </header>
      <section className="px-5 pt-2 sm:px-8">
        <AddressManager initial={addresses} />
      </section>
      <BottomNav />
    </main>
  );
}
